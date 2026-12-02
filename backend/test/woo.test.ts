// Woo-verzoeken: het portaal als bediening van het platform. Het platform is
// nagebootst (de echte routes zijn getest in opendop-mini); hier: wie wat mag,
// wat er naar het platform gaat en wat in de audit komt.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import type { Platform } from "../src/platform.ts";
import { verseDatabase, kop, wijzig, GEHEIM } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance;
const klok = new Date("2026-12-02T09:00:00Z");
const sleutels = new Sleutels(GEHEIM);
const cookie: Record<string, string> = {};
const ID = "11111111-2222-4333-8444-555555555555";

const aanroepen: { methode: string; pad: string; lichaam?: unknown; gemeente: string }[] = [];
let instellingen: Record<string, boolean> = { persoonlijkVernietigen: true, wooToestemmingEigenaar: false };
const nepPlatform = {
  async vraag(methode: string, pad: string, persoon: { gemeente: string }, lichaam?: unknown) {
    aanroepen.push({ methode, pad, lichaam, gemeente: persoon.gemeente });
    if (pad.startsWith("/procedures?")) return { procedures: [{ id: ID, kenmerk: "W-2026-042", termijn: { stand: "let-op" } }] };
    if (pad === `/procedures/${ID}`) return { id: ID, taken: [], logboek: [] };
    if (pad === `/procedures/${ID}/zoekslagen`) return { zoekslagen: [{ id: ID, vraag: "wijkfonds", filters: {}, bronnen: ["register"], aantal: 3, toegevoegd: 1, op: "2026-12-02T10:00:00Z", door: { sub: "a" } }] };
    if (pad === `/procedures/${ID}/stukken`) return { stukken: [{ object: ID, titel: "Brief", ontbreekt: [], beoordeling: null }] };
    if (pad === "/gemeente/instellingen") {
      if (methode === "PUT") instellingen = { ...instellingen, ...(lichaam as Record<string, boolean>) };
      return instellingen;
    }
    if (pad === "/medewerkers") return { medewerkers: [{ sub: "s-1", naam: "Femke de Vries" }, { sub: "s-2", naam: "Joost Bakker" }] };
    if (pad.startsWith("/werkgroepen")) return methode === "GET" ? { werkgroepen: [] } : { id: ID, ...(lichaam as object) };
    return { id: ID };
  },
} as unknown as Platform;

async function sessie(account: string): Promise<string> {
  const token = nieuwToken();
  await pool.query("INSERT INTO sessies (account, token_hash, apparaat, ip, aangemaakt, laatst_actief, hard_einde) VALUES ($1, $2, 'test', '192.0.2.1', $3, $3, $4)", [
    account, sleutels.sessieHash(token), klok, new Date(klok.getTime() + 12 * 3600_000),
  ]);
  return `__Host-oa_beheer=${token}`;
}
const vraag = (c: string, method: "GET" | "PUT" | "POST", url: string, payload?: object) =>
  app.inject({ method, url, headers: method === "GET" ? kop({ cookie: c }) : wijzig({ cookie: c }), payload: method === "GET" ? undefined : JSON.stringify(payload ?? {}) });

before(async () => {
  const d = await verseDatabase("oa_beheer_woo");
  pool = d.pool;
  eigenaar = d.eigenaar;
  app = await bouwApp({ config: d.config, pool, nu: () => klok, platform: nepPlatform }, routes);
  const g = async (naam: string, rechten: string[]) => (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 3) RETURNING id", [naam, rechten])).rows[0].id;
  const groepen = { beheer: await g("Woo", ["woo.view", "woo.manage"]), kijken: await g("Woo kijken", ["woo.view"]), niets: await g("Audit", ["audit.view"]) };
  for (const [email, groep] of [["coordinator@haarlem.nl", groepen.beheer], ["kijk@haarlem.nl", groepen.kijken], ["audit@haarlem.nl", groepen.niets]] as const) {
    const id = (await pool.query("INSERT INTO accounts (email, naam, gemeenten) VALUES ($1, $1, '{haarlem}') RETURNING id", [email])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen VALUES ($1, $2)", [id, groep]);
    cookie[email] = await sessie(id);
  }
});

after(async () => {
  await app.close();
  await pool.end();
  await eigenaar.end();
});

test("de rechten woo.view en woo.manage bestaan (ook in de database)", async () => {
  // De CHECK op groepen kent ze: anders was de groep hierboven niet aangemaakt.
  const r = await pool.query("SELECT rechten FROM groepen WHERE naam = 'Woo'");
  assert.deepEqual(r.rows[0].rechten, ["woo.view", "woo.manage"]);
});

test("verzoeken bekijken: met woo.view, voor de eigen gemeente; zonder recht niet", async () => {
  aanroepen.length = 0;
  const r = await vraag(cookie["kijk@haarlem.nl"]!, "GET", "/api/woo/verzoeken?status=alle");
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().procedures[0].kenmerk, "W-2026-042");
  assert.deepEqual(aanroepen[0], { methode: "GET", pad: "/procedures?status=alle", lichaam: undefined, gemeente: "haarlem" });
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "GET", `/api/woo/verzoeken/${ID}`)).statusCode, 200);
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "GET", `/api/woo/verzoeken/${ID}/stukken`)).json().stukken[0].titel, "Brief");
  assert.equal((await vraag(cookie["audit@haarlem.nl"]!, "GET", `/api/woo/verzoeken/${ID}/stukken`)).statusCode, 403);
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "GET", `/api/woo/verzoeken/${ID}/zoekslagen`)).json().zoekslagen[0].vraag, "wijkfonds");
  assert.equal((await vraag(cookie["audit@haarlem.nl"]!, "GET", "/api/woo/verzoeken")).statusCode, 403);
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "GET", "/api/woo/verzoeken?status=raar")).statusCode, 400);
});

test("afronden en werkgroepen: alleen met woo.manage, en in de audit", async () => {
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "POST", `/api/woo/verzoeken/${ID}/afronden`)).statusCode, 403);
  aanroepen.length = 0;
  const r = await vraag(cookie["coordinator@haarlem.nl"]!, "POST", `/api/woo/verzoeken/${ID}/afronden`);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(aanroepen[0]!.pad, `/procedures/${ID}/afronden`);
  assert.equal((await vraag(cookie["coordinator@haarlem.nl"]!, "POST", `/api/woo/verzoeken/${ID}/verdagen`)).statusCode, 400, "verdagen doet de coördinator in de assistent");

  const leden = [{ sub: "s-1", naam: "Femke de Vries" }];
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "POST", "/api/woo/werkgroepen", { naam: "Team Subsidies", leden })).statusCode, 403);
  const w = await vraag(cookie["coordinator@haarlem.nl"]!, "POST", "/api/woo/werkgroepen", { naam: "Team Subsidies", leden });
  assert.equal(w.statusCode, 200, w.body);
  assert.equal((await vraag(cookie["coordinator@haarlem.nl"]!, "PUT", `/api/woo/werkgroepen/${ID}`, { naam: "Team Subsidies", leden: [], vervallen: true })).statusCode, 200);
  assert.equal((await vraag(cookie["coordinator@haarlem.nl"]!, "POST", "/api/woo/werkgroepen", { naam: "", leden })).statusCode, 400);

  const a = await pool.query("SELECT actie, resultaat FROM audit WHERE actie LIKE 'woo.%' ORDER BY id");
  assert.deepEqual(a.rows.map((x) => `${x.actie}:${x.resultaat}`), ["woo.afronden:ok", "woo.werkgroep:ok", "woo.werkgroep:ok"]);
});

test("medewerkers voor een werkgroep: zonder Keycloak wie het platform kent, met zoeken", async () => {
  const r = await vraag(cookie["coordinator@haarlem.nl"]!, "GET", "/api/woo/medewerkers?zoek=joost");
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { bron: "platform", medewerkers: [{ sub: "s-2", naam: "Joost Bakker" }], meer: false });
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "GET", "/api/woo/medewerkers")).statusCode, 403);
});

test("de instelling toestemming van de eigenaar: lezen met woo.view, wijzigen met woo.manage; alleen die sleutel", async () => {
  assert.deepEqual((await vraag(cookie["kijk@haarlem.nl"]!, "GET", "/api/woo/instellingen")).json(), { wooToestemmingEigenaar: false });
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "PUT", "/api/woo/instellingen", { wooToestemmingEigenaar: true })).statusCode, 403);
  assert.equal((await vraag(cookie["coordinator@haarlem.nl"]!, "PUT", "/api/woo/instellingen", { wooToestemmingEigenaar: true, vierOgen: false })).statusCode, 400, "geen andere instellingen via deze weg");
  const r = await vraag(cookie["coordinator@haarlem.nl"]!, "PUT", "/api/woo/instellingen", { wooToestemmingEigenaar: true });
  assert.deepEqual(r.json(), { wooToestemmingEigenaar: true });
  assert.equal(instellingen.persoonlijkVernietigen, true, "de rest blijft");
});
