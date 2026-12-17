// Pagina Medewerkers: het PPL-niveau van medewerkers van de gemeente die je
// beheert. Keycloak is nagebootst, met dezelfde grenzen als het echte
// service-account (alleen ppl-rollen toekennen); de echte aanroepen zijn apart
// getest tegen Keycloak 26.8.2.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type pg from "pg";
import type { FastifyInstance } from "fastify";
import { bouwApp } from "../src/app.ts";
import { routes } from "../src/routes/index.ts";
import { KeycloakBeheer } from "../src/keycloakbeheer.ts";
import { voerMedewerkerwijzigingenUit } from "../src/medewerkerplanning.ts";
import { Sleutels, nieuwToken } from "../src/sleutels.ts";
import { verseDatabase, testConfig, kop, wijzig, GEHEIM } from "./hulp.ts";

let pool: pg.Pool, eigenaar: pg.Pool, app: FastifyInstance, keycloak: KeycloakBeheer;
let klok = new Date("2026-11-26T09:00:00Z");
const sleutels = new Sleutels(GEHEIM);
const cookie: Record<string, string> = {};

const U = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ROL: Record<string, string> = { medewerker: "r-m", beheerder: "r-b", vrijgever: "r-v", "ppl-1": "r-1", "ppl-2": "r-2", "ppl-3": "r-3" };
// Femke is lid van de organisatie Haarlem; Test heeft het attribuut gemeente=haarlem; Zoë is van Zandvoort; Ilse beheert het portaal.
type G = { id: string; username: string; email?: string; firstName?: string; lastName?: string; org: string | null; orgs?: string[]; attributes: Record<string, string[]>; enabled?: boolean; requiredActions?: string[] };
const gebruikers: G[] = [
  { id: U(1), username: "femke@haarlem.nl", email: "femke@haarlem.nl", firstName: "Femke", lastName: "de Vries", org: "o-1", attributes: {} },
  { id: U(2), username: "test.haarlem", email: undefined, org: null, attributes: { gemeente: ["haarlem"] } },
  { id: U(3), username: "zoe@zandvoort.nl", email: "zoe@zandvoort.nl", org: "o-2", attributes: {} },
  { id: U(4), username: "ilse@haarlem.nl", email: "ilse@haarlem.nl", org: "o-1", attributes: {} },
];
const rollen: Record<string, string[]> = { [U(1)]: ["medewerker", "ppl-1"], [U(2)]: ["medewerker"], [U(3)]: ["medewerker", "ppl-1"], [U(4)]: ["medewerker", "beheerder", "ppl-3"] };
const uitgelogd: string[] = [];
const mails: [string, string[]][] = [];
let mailserver = true;
let magMedewerker = true;
let magAanmaken = true;
const portaalmails: { aan: string[]; onderwerp: string }[] = [];
const nepKeycloak = (async (url: string | URL, init?: RequestInit) => {
  const u = new URL(String(url));
  const m = init?.method ?? "GET";
  const json = (status: number, j?: unknown) => new Response(j === undefined ? null : JSON.stringify(j), { status, headers: { "content-type": "application/json" } });
  const naarRollen = (namen: string[]) => namen.map((name) => ({ id: ROL[name], name }));
  const pad = u.pathname.replace(/^.*\/admin\/realms\/gemeenten/, "");
  if (u.pathname.endsWith("/token")) return json(200, { access_token: "t", expires_in: 300 });
  if (pad === "/organizations") return json(200, [{ id: "o-1", alias: "haarlem", name: "Gemeente Haarlem", domains: [{ name: "haarlem.nl" }] }, { id: "o-2", alias: "zandvoort", name: "Gemeente Zandvoort", domains: [{ name: "zandvoort.nl" }] }]);
  let x = /^\/organizations\/([^/]+)\/members$/.exec(pad);
  if (x && m === "POST") { const g = gebruikers.find((y) => y.id === JSON.parse(String(init!.body)))!; g.org ??= x[1]!; (g.orgs ??= []).push(x[1]!); return json(201); }
  if (x) return json(200, gebruikers.filter((g) => g.org === x![1] || g.orgs?.includes(x![1]!)));
  x = /^\/organizations\/([^/]+)\/members\/([^/]+)$/.exec(pad);
  if (x) return gebruikers.some((g) => (g.org === x![1] || g.orgs?.includes(x![1]!)) && g.id === x![2]) ? json(200, {}) : json(404, {});
  if (pad === "/users" && m === "POST" && !magAanmaken) return json(403, {});
  if (pad === "/users" && m === "POST") {
    const b = JSON.parse(String(init!.body));
    const id = U(gebruikers.length + 1);
    gebruikers.push({ ...b, id, org: null });
    rollen[id] = [];
    return json(201);
  }
  if (pad === "/users") {
    const q = u.searchParams;
    if (q.get("username")) return json(200, gebruikers.filter((g) => g.username === q.get("username")));
    if (q.get("email")) return json(200, gebruikers.filter((g) => g.email === q.get("email")));
    const [k, v] = (q.get("q") ?? ":").split(":");
    return json(200, gebruikers.filter((g) => g.attributes[k!]?.includes(v!)));
  }
  x = /^\/users\/([^/]+)\/logout$/.exec(pad);
  if (x) return (uitgelogd.push(x[1]!), json(204));
  x = /^\/users\/([^/]+)\/execute-actions-email$/.exec(pad);
  if (x) return mailserver ? (mails.push([x[1]!, JSON.parse(String(init!.body))]), json(204)) : json(500, {});
  x = /^\/users\/([^/]+)$/.exec(pad);
  if (x && m === "DELETE") { gebruikers.splice(gebruikers.findIndex((y) => y.id === x![1]), 1); return json(204); }
  if (x && m === "PUT") { Object.assign(gebruikers.find((y) => y.id === x![1])!, JSON.parse(String(init!.body))); return json(204); }
  if (x) { const g = gebruikers.find((y) => y.id === x![1]); return g ? json(200, g) : json(404, {}); }
  x = /^\/users\/([^/]+)\/role-mappings\/realm(\/available)?$/.exec(pad);
  if (x) {
    const id = x[1]!;
    if (x[2]) return json(200, naarRollen([...(magMedewerker ? ["medewerker"] : []), "ppl-1", "ppl-2", "ppl-3"].filter((r) => !rollen[id]!.includes(r))));
    if (m === "GET") return json(200, naarRollen(rollen[id]!));
    const lijst = JSON.parse(String(init!.body)) as { name: string }[];
    if (lijst.some((r) => !/^(ppl-[123]|medewerker)$/.test(r.name))) return json(403, {});
    rollen[id] = m === "POST" ? [...rollen[id]!, ...lijst.map((r) => r.name)] : rollen[id]!.filter((r) => !lijst.some((y) => y.name === r));
    return json(204);
  }
  return json(404, {});
}) as typeof fetch;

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
  const d = await verseDatabase("oa_beheer_mw");
  pool = d.pool;
  eigenaar = d.eigenaar;
  const config = testConfig("oa_beheer_mw", { GEMEENTEN: "haarlem:Gemeente Haarlem:haarlem.nl,zandvoort:Gemeente Zandvoort:zandvoort.nl" });
  keycloak = new KeycloakBeheer("https://id.test.nl/realms/gemeenten", "oa-beheer", "geheim", nepKeycloak);
  const mailer = { verstuur: async (b: { aan: string[]; onderwerp: string }) => void portaalmails.push(b) } as never;
  app = await bouwApp({ config, pool, nu: () => klok, keycloak, mailer }, routes);
  const g = async (naam: string, rechten: string[]) => (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 3) RETURNING id", [naam, rechten])).rows[0].id;
  const beheer = await g("Medewerkers", ["medewerkers.view", "medewerkers.manage", "accounts.view", "accounts.manage"]);
  const kijken = await g("Kijken", ["medewerkers.view"]);
  for (const [email, bereik, groep] of [["ilse@haarlem.nl", ["haarlem"], beheer], ["kijk@haarlem.nl", ["haarlem"], kijken], ["anne@zandvoort.nl", ["zandvoort"], beheer]] as const) {
    const id = (await pool.query("INSERT INTO accounts (email, naam, gemeenten) VALUES ($1, $1, $2) RETURNING id", [email, bereik])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen VALUES ($1, $2)", [id, groep]);
    cookie[email] = await sessie(id);
  }
});

after(async () => {
  await app.close();
  await pool.end();
  await eigenaar.end();
});

test("overzicht: leden van de organisatie en wie het attribuut gemeente heeft, met rollen en niveau", async () => {
  const r = await vraag(cookie["kijk@haarlem.nl"]!, "GET", "/api/medewerkers");
  assert.equal(r.statusCode, 200, r.body);
  const j = r.json();
  assert.equal(j.gemeente, "haarlem");
  assert.equal(j.magWijzigen, false);
  assert.deepEqual(j.medewerkers.map((m: { gebruikersnaam: string; niveau: number; rollen: string[] }) => [m.gebruikersnaam, m.niveau, m.rollen.join(",")]), [
    ["femke@haarlem.nl", 1, "medewerker"],
    ["ilse@haarlem.nl", 3, "medewerker,beheerder"],
    ["test.haarlem", 0, "medewerker"],
  ]);
  assert.equal(j.medewerkers.find((m: { naam: string }) => m.naam === "Femke de Vries") !== undefined, true);
});

test("niveau wijzigen: met reden, in Keycloak en in de audit", async () => {
  const r = await vraag(cookie["ilse@haarlem.nl"]!, "PUT", `/api/medewerkers/${U(2)}/niveau`, { niveau: 2, reden: "Wmo-consulent, werkt met gezondheidsgegevens" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(rollen[U(2)], ["medewerker", "ppl-2"]);
  // Omlaag: de hogere rol gaat weg; 0: geen ppl-rol meer.
  await vraag(cookie["ilse@haarlem.nl"]!, "PUT", `/api/medewerkers/${U(2)}/niveau`, { niveau: 1, reden: "Andere functie" });
  assert.deepEqual(rollen[U(2)], ["medewerker", "ppl-1"]);
  await vraag(cookie["ilse@haarlem.nl"]!, "PUT", `/api/medewerkers/${U(1)}/niveau`, { niveau: 0, reden: "Uit dienst per 1 december" });
  assert.deepEqual(rollen[U(1)], ["medewerker"]);
  // Na een ander niveau: uitgelogd, zodat het nieuwe niveau meteen bij de volgende keer inloggen geldt.
  assert.deepEqual(uitgelogd.splice(0), [U(2), U(2), U(1)]);
  const a = await eigenaar.query("SELECT doel, details FROM beheer.audit WHERE actie = 'medewerker.niveau' ORDER BY id");
  assert.deepEqual(a.rows.map((x) => [x.details.medewerker, x.details.van, x.details.naar]), [["test.haarlem", 0, 2], ["test.haarlem", 2, 1], ["femke@haarlem.nl", 1, 0]]);
  assert.equal(a.rows[0].details.reden, "Wmo-consulent, werkt met gezondheidsgegevens");
});

test("weigert: zonder recht, zonder reden, een medewerker van een andere gemeente, je eigen niveau", async () => {
  const zet = (c: string, id: string, b: object) => vraag(cookie[c]!, "PUT", `/api/medewerkers/${id}/niveau`, b);
  assert.equal((await zet("kijk@haarlem.nl", U(2), { niveau: 3, reden: "Zomaar even" })).statusCode, 403);
  assert.equal((await zet("ilse@haarlem.nl", U(2), { niveau: 3 })).json().fout, "verzoek-ongeldig");
  assert.equal((await zet("ilse@haarlem.nl", U(2), { niveau: 4, reden: "Te hoog niveau" })).json().fout, "verzoek-ongeldig");
  assert.equal((await zet("ilse@haarlem.nl", U(3), { niveau: 3, reden: "Andere gemeente" })).json().fout, "niet-gevonden");
  assert.equal((await zet("anne@zandvoort.nl", U(2), { niveau: 3, reden: "Andere gemeente" })).json().fout, "niet-gevonden");
  assert.equal((await zet("ilse@haarlem.nl", U(4), { niveau: 1, reden: "Mijn eigen niveau" })).json().fout, "eigen-niveau");
  assert.deepEqual(rollen[U(3)], ["medewerker", "ppl-1"]);
  assert.deepEqual(rollen[U(4)], ["medewerker", "beheerder", "ppl-3"]);
  // Wie zelf een account is, ziet dat in de lijst.
  const j = (await vraag(cookie["ilse@haarlem.nl"]!, "GET", "/api/medewerkers")).json();
  assert.equal(j.medewerkers.find((m: { zelf: boolean }) => m.zelf).gebruikersnaam, "ilse@haarlem.nl");
});

test("toevoegen: Keycloak-gebruiker met gemeente, rollen, lid van de organisatie, en de mail om in te stellen", async () => {
  const r = await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/medewerkers", { email: "Joost@Haarlem.nl", voornaam: "Joost", achternaam: "Kok", niveau: 2, reden: "Nieuwe Wmo-consulent" });
  assert.equal(r.statusCode, 200, r.body);
  const j = r.json();
  assert.equal(j.mail, true);
  assert.equal(j.medewerker.niveau, 2);
  assert.equal(j.medewerker.wachtOpInstellen, true);
  const g = gebruikers.find((x) => x.username === "joost@haarlem.nl")!;
  assert.equal(g.org, "o-1");
  assert.deepEqual(g.attributes, { gemeente: ["haarlem"] });
  assert.deepEqual(rollen[g.id], ["medewerker", "ppl-2"]);
  assert.deepEqual(mails.splice(0), [[g.id, ["UPDATE_PASSWORD", "CONFIGURE_TOTP"]]]);
  // Bestaat al; een ander domein wordt geen lid van de organisatie (wel het attribuut).
  assert.equal((await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/medewerkers", { email: "joost@haarlem.nl", voornaam: "J", achternaam: "K", niveau: 1, reden: "Nog een keer" })).json().fout, "bestaat-al");
  await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/medewerkers", { email: "extern@bureau.nl", voornaam: "Eva", achternaam: "Extern", niveau: 0, reden: "Inhuur, zonder persoonsgegevens" });
  const e = gebruikers.find((x) => x.username === "extern@bureau.nl")!;
  assert.equal(e.org, null);
  assert.deepEqual(rollen[e.id], ["medewerker"]);
  // Zonder mailserver: toch aangemaakt, met de melding dat de mail niet weg is.
  mailserver = false;
  assert.equal((await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/medewerkers", { email: "pim@haarlem.nl", voornaam: "Pim", achternaam: "Post", niveau: 1, reden: "Nieuwe medewerker" })).json().mail, false);
  assert.equal((await vraag(cookie["ilse@haarlem.nl"]!, "POST", `/api/medewerkers/${g.id}/herstelmail`, { wachtwoord: true, authenticator: false, reden: "Wachtwoord vergeten" })).json().fout, "mail-mislukt");
  // Zonder e-mailadres in Keycloak (test.haarlem) kan er geen mail heen.
  assert.equal((await vraag(cookie["ilse@haarlem.nl"]!, "POST", `/api/medewerkers/${U(2)}/herstelmail`, { wachtwoord: true, authenticator: false, reden: "Wachtwoord vergeten" })).json().fout, "geen-email");
  mailserver = true;
  const a = await eigenaar.query("SELECT details FROM beheer.audit WHERE actie = 'medewerker.aangemaakt' ORDER BY id");
  assert.deepEqual(a.rows.map((x) => [x.details.medewerker, x.details.niveau, x.details.mail]), [["joost@haarlem.nl", 2, true], ["extern@bureau.nl", 0, true], ["pim@haarlem.nl", 1, false]]);
  // Zonder recht niet.
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "POST", "/api/medewerkers", { email: "x@haarlem.nl", voornaam: "X", achternaam: "Y", niveau: 0, reden: "Zonder recht" })).statusCode, 403);
});

test("herstelmail: wachtwoord en/of authenticator; niet voor jezelf of een andere gemeente", async () => {
  const mail = (c: string, id: string, b: object) => vraag(cookie[c]!, "POST", `/api/medewerkers/${id}/herstelmail`, b);
  mails.splice(0);
  assert.equal((await mail("ilse@haarlem.nl", U(1), { wachtwoord: false, authenticator: true, reden: "Nieuwe telefoon" })).statusCode, 200);
  assert.deepEqual(mails.splice(0), [[U(1), ["CONFIGURE_TOTP"]]]);
  assert.equal((await mail("ilse@haarlem.nl", U(1), { wachtwoord: false, authenticator: false, reden: "Niets gekozen" })).json().fout, "verzoek-ongeldig");
  assert.equal((await mail("ilse@haarlem.nl", U(4), { wachtwoord: true, authenticator: true, reden: "Mijn eigen account" })).json().fout, "eigen-account");
  assert.equal((await mail("ilse@haarlem.nl", U(3), { wachtwoord: true, authenticator: true, reden: "Andere gemeente" })).json().fout, "niet-gevonden");
  assert.equal(mails.length, 0);
});

test("uitschakelen: nu (met uitloggen), of op een datum; annuleren; weer inschakelen", async () => {
  const zet = (id: string, b: object) => vraag(cookie["ilse@haarlem.nl"]!, "POST", `/api/medewerkers/${id}/actief`, b);
  assert.deepEqual((await zet(U(1), { actief: false, reden: "Langdurig afwezig" })).json(), { uitgevoerd: true });
  assert.equal(gebruikers.find((g) => g.id === U(1))!.enabled, false);
  assert.deepEqual(uitgelogd.splice(0), [U(1)]);
  // Een uitgeschakelde medewerker krijgt geen herstelmail.
  assert.equal((await vraag(cookie["ilse@haarlem.nl"]!, "POST", `/api/medewerkers/${U(1)}/herstelmail`, { wachtwoord: true, authenticator: false, reden: "Wachtwoord vergeten" })).json().fout, "uitgeschakeld");
  assert.deepEqual((await zet(U(1), { actief: true, reden: "Weer terug" })).json(), { uitgevoerd: true });
  assert.equal(gebruikers.find((g) => g.id === U(1))!.enabled, true);

  // Op een datum: eerst gepland en zichtbaar in de lijst, daarna uitgevoerd door de planner.
  const r = await zet(U(2), { actief: false, reden: "Uit dienst per 1 december", ingang: "2026-12-01T00:00:00Z" });
  assert.equal(r.json().uitgevoerd, false);
  const lijst = (await vraag(cookie["ilse@haarlem.nl"]!, "GET", "/api/medewerkers")).json();
  const t = lijst.medewerkers.find((m: { id: string }) => m.id === U(2));
  assert.equal(t.gepland.length, 1);
  assert.equal(t.gepland[0].actief, false);
  assert.equal(await voerMedewerkerwijzigingenUit({ pool, keycloak }, klok), 0);
  assert.notEqual(gebruikers.find((g) => g.id === U(2))!.enabled, false);
  assert.equal(await voerMedewerkerwijzigingenUit({ pool, keycloak }, new Date("2026-12-01T00:00:30Z")), 1);
  assert.equal(gebruikers.find((g) => g.id === U(2))!.enabled, false);
  assert.deepEqual(uitgelogd.splice(0), [U(2)]);

  // Annuleren: de rij blijft, met wie en waarom; de planner doet er niets meer mee.
  const p2 = (await zet(U(1), { actief: false, reden: "Uit dienst per 1 januari", ingang: "2027-01-01T00:00:00Z" })).json();
  assert.equal(p2.uitgevoerd, false);
  const id = (await pool.query("SELECT id FROM medewerkerwijzigingen WHERE medewerker = $1 AND uitgevoerd IS NULL", [U(1)])).rows[0].id;
  assert.equal((await vraag(cookie["anne@zandvoort.nl"]!, "POST", `/api/medewerkers/gepland/${id}/annuleren`, { reden: "Andere gemeente" })).json().fout, "niet-gevonden");
  assert.equal((await vraag(cookie["ilse@haarlem.nl"]!, "POST", `/api/medewerkers/gepland/${id}/annuleren`, { reden: "Contract verlengd" })).statusCode, 200);
  assert.equal(await voerMedewerkerwijzigingenUit({ pool, keycloak }, new Date("2027-01-02T00:00:00Z")), 0);
  assert.equal(gebruikers.find((g) => g.id === U(1))!.enabled, true);
  const a = await eigenaar.query("SELECT actie FROM beheer.audit WHERE actie LIKE 'medewerker.%' AND actie <> 'medewerker.niveau' AND actie <> 'medewerker.aangemaakt' AND actie <> 'medewerker.herstelmail' ORDER BY id");
  assert.deepEqual(a.rows.map((x) => x.actie), ["medewerker.uitgeschakeld", "medewerker.ingeschakeld", "medewerker.gepland", "medewerker.uitgeschakeld", "medewerker.gepland", "medewerker.gepland.geannuleerd"]);
  // Niet jezelf, niet een andere gemeente.
  assert.equal((await zet(U(4), { actief: false, reden: "Mijn eigen account" })).json().fout, "eigen-account");
  assert.equal((await zet(U(3), { actief: false, reden: "Andere gemeente" })).json().fout, "niet-gevonden");
});

test("uitnodiging opnieuw: portaalmail, en de Keycloak-mail als het inlogaccount nog moet worden ingesteld", async () => {
  const account = async (email: string, sub: string | null = null) =>
    (await pool.query("INSERT INTO accounts (email, naam, gemeenten, keycloak_sub) VALUES ($1, $1, '{haarlem}', $2) RETURNING id", [email, sub])).rows[0].id as string;
  const uit = (id: string) => vraag(cookie["ilse@haarlem.nl"]!, "POST", `/api/accounts/${id}/uitnodiging`);
  mails.splice(0);
  portaalmails.splice(0);
  // Joost is net toegevoegd en heeft zijn account nog niet ingesteld: beide mails.
  const joost = await account("joost@haarlem.nl");
  const r = await uit(joost);
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { portaal: true, keycloak: "verstuurd" });
  assert.deepEqual(portaalmails.splice(0).map((m) => m.aan), [["joost@haarlem.nl"]]);
  const jid = gebruikers.find((g) => g.username === "joost@haarlem.nl")!.id;
  assert.deepEqual(mails.splice(0), [[jid, ["UPDATE_PASSWORD", "CONFIGURE_TOTP"]]]);
  // Meteen nog een keer: te snel.
  assert.equal((await uit(joost)).json().fout, "te-snel");
  // Femke heeft haar account al ingesteld: alleen de portaalmail. Iemand zonder inlogaccount: idem, met die melding.
  assert.deepEqual((await uit(await account("femke@haarlem.nl"))).json(), { portaal: true, keycloak: "al-ingesteld" });
  assert.deepEqual((await uit(await account("nog.niemand@haarlem.nl"))).json(), { portaal: true, keycloak: "geen-inlogaccount" });
  assert.equal(mails.length, 0);
  // Al ingelogd (gekoppeld): niet meer nodig. Zonder recht: niet.
  assert.equal((await uit(await account("al@haarlem.nl", "sub-al"))).json().fout, "al-ingelogd");
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "POST", `/api/accounts/${joost}/uitnodiging`)).statusCode, 403);
  const a = await eigenaar.query("SELECT details FROM beheer.audit WHERE actie = 'account.uitnodiging' ORDER BY id");
  assert.deepEqual(a.rows.map((x) => x.details.keycloak), ["verstuurd", "al-ingesteld", "geen-inlogaccount"]);
});

test("zonder de rechten in Keycloak: een melding met de stap en het herstel, en geen half aangemaakte gebruiker", async () => {
  const nieuw = (email: string) => vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/medewerkers", { email, voornaam: "Hubert-Jan", achternaam: "Hubeek", niveau: 2, reden: "Developer / Contributor" });
  magAanmaken = false;
  let j = (await nieuw("hhubeek@haarlem.nl")).json();
  magAanmaken = true;
  assert.equal(j.fout, "keycloak-geen-recht");
  assert.match(j.melding, /het aanmaken van de gebruiker/);
  assert.match(j.melding, /inlog\.sh portaal/);
  // Wel aanmaken, maar de rol medewerker niet mogen toekennen (stand van 0.38): de gebruiker gaat weer weg.
  magMedewerker = false;
  j = (await nieuw("hhubeek@haarlem.nl")).json();
  magMedewerker = true;
  assert.equal(j.fout, "keycloak-geen-rol");
  assert.match(j.melding, /medewerker/);
  assert.equal(gebruikers.some((g) => g.username === "hhubeek@haarlem.nl"), false);
  // Met de rechten: gewoon toegevoegd.
  assert.equal((await nieuw("hhubeek@haarlem.nl")).statusCode, 200);
});

test("account met medewerker: in één gemeente, in meer gemeenten (lid van elk, met thuisgemeente), of bestond al", async () => {
  const g = async (naam: string, rechten: string[]) => (await pool.query("INSERT INTO groepen (naam, rechten, niveau) VALUES ($1, $2, 3) RETURNING id", [naam, rechten])).rows[0].id;
  const alles = await g("Accounts en medewerkers GR", ["accounts.view", "accounts.manage", "medewerkers.view", "medewerkers.manage"]);
  const alleenAccounts = await g("Alleen accounts", ["accounts.view", "accounts.manage"]);
  const maak = async (email: string, bereik: string[] | null, groep: string) => {
    const id = (await pool.query("INSERT INTO accounts (email, naam, gemeenten) VALUES ($1, $1, $2) RETURNING id", [email, bereik])).rows[0].id;
    await pool.query("INSERT INTO lidmaatschappen VALUES ($1, $2)", [id, groep]);
    return sessie(id);
  };
  const gr = await maak("gr@haarlem.nl", null, alles);
  const acc = await maak("acc@haarlem.nl", ["haarlem"], alleenAccounts);
  portaalmails.splice(0);
  mails.splice(0);

  // Eén gemeente: zoals de pagina Medewerkers, met de mail van Keycloak; en de uitnodiging van het portaal.
  let r = await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/accounts", {
    email: "Demo1@Voorbeeld.nl", naam: "Demo Een", taal: "nl", groepen: [], reden: "Account voor de demo",
    medewerker: { voornaam: "Demo", achternaam: "Een", niveau: 1, gemeente: "haarlem" },
  });
  assert.equal(r.statusCode, 201, r.body);
  assert.deepEqual(r.json().medewerker, { aangemaakt: true, mail: true, gemeenten: ["haarlem"], zonderOrganisatie: [] });
  const d1 = gebruikers.find((x) => x.username === "demo1@voorbeeld.nl")!;
  assert.deepEqual(d1.attributes, { gemeente: ["haarlem"] });
  assert.deepEqual(rollen[d1.id], ["medewerker", "ppl-1"]);
  assert.deepEqual(mails.splice(0), [[d1.id, ["UPDATE_PASSWORD", "CONFIGURE_TOTP"]]]);
  assert.deepEqual(portaalmails.splice(0).map((m) => m.aan), [["demo1@voorbeeld.nl"]]);

  // Meer gemeenten: thuisgemeente Zandvoort, lid van beide organisaties (ook al past het domein bij geen van beide).
  r = await vraag(gr, "POST", "/api/accounts", {
    email: "demo2@voorbeeld.nl", naam: "Demo Twee", taal: "nl", groepen: [], gemeenten: ["haarlem", "zandvoort"], reden: "Account voor de demo",
    medewerker: { voornaam: "Demo", achternaam: "Twee", niveau: 0, gemeente: "zandvoort", gemeenten: ["haarlem", "zandvoort"] },
  });
  assert.equal(r.statusCode, 201, r.body);
  assert.equal(r.json().medewerker.aangemaakt, true);
  const d2 = gebruikers.find((x) => x.username === "demo2@voorbeeld.nl")!;
  assert.deepEqual(d2.attributes, { gemeente: ["zandvoort"] });
  assert.deepEqual([...(d2.orgs ?? [])].sort(), ["o-1", "o-2"]);
  const a = await eigenaar.query("SELECT details FROM beheer.audit WHERE actie = 'medewerker.aangemaakt' AND details->>'via' = 'account' ORDER BY id");
  assert.deepEqual(a.rows.map((x) => [x.details.medewerker, x.details.gemeente, x.details.gemeenten]), [["demo1@voorbeeld.nl", "haarlem", ["haarlem"]], ["demo2@voorbeeld.nl", "zandvoort", ["zandvoort", "haarlem"]]]);

  // Bestaat al in Keycloak: het account komt er wel, de medewerker blijft zoals hij was.
  r = await vraag(gr, "POST", "/api/accounts", {
    email: "zoe@zandvoort.nl", naam: "Zoë", taal: "nl", groepen: [], gemeenten: ["zandvoort"], reden: "Zoë krijgt toegang",
    medewerker: { voornaam: "Zoë", achternaam: "Zand", niveau: 3, gemeente: "zandvoort" },
  });
  assert.equal(r.statusCode, 201, r.body);
  assert.deepEqual(r.json().medewerker, { aangemaakt: false, bestondAl: true });
  assert.deepEqual(rollen[U(3)], ["medewerker", "ppl-1"]);

  // Mislukt in Keycloak: het account blijft, met de melding.
  magAanmaken = false;
  r = await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/accounts", {
    email: "demo3@voorbeeld.nl", naam: "Demo Drie", taal: "nl", groepen: [], reden: "Account voor de demo",
    medewerker: { voornaam: "Demo", achternaam: "Drie", niveau: 0, gemeente: "haarlem" },
  });
  magAanmaken = true;
  assert.equal(r.statusCode, 201, r.body);
  assert.equal(r.json().medewerker.aangemaakt, false);
  assert.match(r.json().medewerker.fout, /Keycloak/);

  // Weigert: zonder recht op medewerkers; een gemeente buiten het account; buiten je eigen bereik.
  const zonder = { email: "x1@voorbeeld.nl", naam: "X", taal: "nl", groepen: [], reden: "Account voor de demo" };
  r = await vraag(acc, "POST", "/api/accounts", { ...zonder, medewerker: { voornaam: "X", achternaam: "Y", niveau: 0, gemeente: "haarlem" } });
  assert.equal(r.statusCode, 403);
  assert.equal((await vraag(acc, "POST", "/api/accounts", zonder)).statusCode, 201, "zonder medewerker mag het wel");
  r = await vraag(gr, "POST", "/api/accounts", { ...zonder, email: "x2@voorbeeld.nl", gemeenten: ["haarlem"], medewerker: { voornaam: "X", achternaam: "Y", niveau: 0, gemeente: "zandvoort" } });
  assert.equal(r.json().fout, "medewerker-buiten-bereik");
  r = await vraag(cookie["ilse@haarlem.nl"]!, "POST", "/api/accounts", { ...zonder, email: "x3@voorbeeld.nl", medewerker: { voornaam: "X", achternaam: "Y", niveau: 0, gemeente: "haarlem", gemeenten: ["zandvoort"] } });
  assert.equal(r.statusCode, 403);
  assert.equal(gebruikers.some((x) => /^x[123]@/.test(x.username)), false);
});

test("accountpagina: inlogaccount ja of nee, en de medewerker achteraf aanmaken", async () => {
  // Een portaalaccount zonder inlogaccount in Keycloak (zoals de demo-accounts van vóór 0.26.0).
  const id = (await pool.query("INSERT INTO accounts (email, naam, gemeenten) VALUES ('later@voorbeeld.nl', 'Later', '{haarlem}') RETURNING id")).rows[0].id;
  const ilse = cookie["ilse@haarlem.nl"]!;
  assert.equal((await vraag(ilse, "GET", `/api/accounts/${id}`)).json().inlogaccount, false);
  mails.splice(0);

  const velden = { voornaam: "Lot", achternaam: "Later", niveau: 1, gemeente: "haarlem", reden: "Inlogaccount voor de demo" };
  // Niet buiten de gemeenten van het account, en niet zonder recht op medewerkers.
  assert.equal((await vraag(ilse, "POST", `/api/accounts/${id}/medewerker`, { ...velden, gemeente: "zandvoort" })).statusCode, 403);
  assert.equal((await vraag(cookie["kijk@haarlem.nl"]!, "POST", `/api/accounts/${id}/medewerker`, velden)).statusCode, 403);

  const r = await vraag(ilse, "POST", `/api/accounts/${id}/medewerker`, velden);
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { aangemaakt: true, mail: true, gemeenten: ["haarlem"], zonderOrganisatie: [] });
  const g = gebruikers.find((x) => x.username === "later@voorbeeld.nl")!;
  assert.deepEqual(rollen[g.id], ["medewerker", "ppl-1"]);
  assert.deepEqual(mails.splice(0), [[g.id, ["UPDATE_PASSWORD", "CONFIGURE_TOTP"]]]);
  assert.equal((await vraag(ilse, "GET", `/api/accounts/${id}`)).json().inlogaccount, true);
  // Een tweede keer: bestaat al.
  assert.equal((await vraag(ilse, "POST", `/api/accounts/${id}/medewerker`, velden)).json().fout, "bestaat-al");
  const a = await eigenaar.query("SELECT details FROM beheer.audit WHERE actie = 'medewerker.aangemaakt' AND details->>'medewerker' = 'later@voorbeeld.nl'");
  assert.equal(a.rows[0].details.reden, "Inlogaccount voor de demo");
});
