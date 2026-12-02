import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppFout } from "../app.js";
import { schrijfAudit } from "../audit.js";
import type { Platform } from "../platform.js";
import { vereis } from "../toegang.js";
import type { Recht } from "../persoon.js";

/**
 * Woo-verzoeken (OA-ontwerp woo), per gemeente:
 *
 * - Overzicht en bewaking (woo.view): de lopende verzoeken met de stand van
 *   de beslistermijn, per verzoek de taken en het logboek.
 * - Beheer (woo.manage): werkgroepen (afdelingen of teams die taken krijgen),
 *   een verzoek afronden of de coördinator wijzigen, en de instelling of de
 *   eigenaar van een stuk om toestemming wordt gevraagd.
 *
 * De verzoeken, taken en werkgroepen staan in het platform; het portaal is de
 * bediening en het platform toetst zelf. Elke wijziging komt in de audit.
 */

function platformVan(req: FastifyRequest): Platform {
  const p = req.server.diensten.platform;
  if (!p) throw new AppFout(409, "platform-uit", "Het platform is niet gekoppeld aan dit portaal. Zie INRICHTING.md, stap 9.");
  return p;
}

function eenVan(req: FastifyRequest, ...rechten: Recht[]): void {
  if (!rechten.some((r) => req.persoon?.rechten.has(r))) vereis(req, rechten[0]!);
}

const ID = { type: "object", properties: { id: { type: "string", pattern: "^[0-9a-fA-F-]{36}$" } } } as const;
const PERSOON = {
  type: "object",
  required: ["sub"],
  additionalProperties: false,
  properties: { sub: { type: "string", minLength: 1, maxLength: 200 }, naam: { type: "string", maxLength: 200 } },
} as const;
const WERKGROEP = {
  type: "object",
  required: ["naam", "leden"],
  additionalProperties: false,
  properties: {
    naam: { type: "string", minLength: 1, maxLength: 100 },
    omschrijving: { type: ["string", "null"], maxLength: 500 },
    leden: { type: "array", maxItems: 500, items: PERSOON },
    vervallen: { type: "boolean" },
  },
} as const;
type Werkgroep = { naam: string; omschrijving?: string | null; leden: { sub: string; naam?: string }[]; vervallen?: boolean };

export async function wooRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;

  async function metAudit<T>(req: FastifyRequest, actie: string, doel: string, details: Record<string, unknown>, werk: () => Promise<T>): Promise<T> {
    const p = req.persoon!;
    const schrijf = (resultaat: "ok" | "geweigerd", extra: Record<string, unknown> = {}) =>
      schrijfAudit(d.pool, { account: p.id, email: p.email, actie, doel, ip: req.ip, resultaat, details: { gemeente: p.gemeente, ...details, ...extra } });
    try {
      const uit = await werk();
      await schrijf("ok");
      return uit;
    } catch (e) {
      await schrijf("geweigerd", { fout: (e as Error).message });
      throw e;
    }
  }

  // --- Verzoeken --------------------------------------------------------------

  app.get<{ Querystring: { status?: "open" | "alle" } }>(
    "/api/woo/verzoeken",
    { schema: { querystring: { type: "object", additionalProperties: false, properties: { status: { enum: ["open", "alle"] } } } } },
    async (req) => {
      eenVan(req, "woo.view", "woo.manage");
      return platformVan(req).vraag("GET", `/procedures?status=${req.query.status ?? "open"}`, req.persoon!);
    },
  );

  app.get<{ Params: { id: string } }>("/api/woo/verzoeken/:id", { schema: { params: ID } }, async (req) => {
    eenVan(req, "woo.view", "woo.manage");
    return platformVan(req).vraag("GET", `/procedures/${req.params.id}`, req.persoon!);
  });

  /** De stukken van het dossier met hun beoordeling (fase 2). */
  app.get<{ Params: { id: string } }>("/api/woo/verzoeken/:id/stukken", { schema: { params: ID } }, async (req) => {
    eenVan(req, "woo.view", "woo.manage");
    return platformVan(req).vraag("GET", `/procedures/${req.params.id}/stukken`, req.persoon!);
  });

  /** Hoe er is gezocht (fase 3). */
  app.get<{ Params: { id: string } }>("/api/woo/verzoeken/:id/zoekslagen", { schema: { params: ID } }, async (req) => {
    eenVan(req, "woo.view", "woo.manage");
    return platformVan(req).vraag("GET", `/procedures/${req.params.id}/zoekslagen`, req.persoon!);
  });

  app.post<{ Params: { id: string; actie: "afronden" | "wijzigen" }; Body: { coordinator?: { sub: string; naam?: string } | null; behandelaar?: { sub: string; naam?: string } | null } }>(
    "/api/woo/verzoeken/:id/:actie",
    {
      schema: {
        params: { type: "object", properties: { id: ID.properties.id, actie: { enum: ["afronden", "wijzigen"] } } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { coordinator: { anyOf: [PERSOON, { type: "null" }] }, behandelaar: { anyOf: [PERSOON, { type: "null" }] } },
        },
      },
    },
    async (req) => {
      vereis(req, "woo.manage");
      return metAudit(req, `woo.${req.params.actie}`, `verzoek ${req.params.id}`, { ...req.body }, () =>
        platformVan(req).vraag("POST", `/procedures/${req.params.id}/${req.params.actie}`, req.persoon!, req.body ?? {}),
      );
    },
  );

  // --- Werkgroepen ------------------------------------------------------------

  app.get("/api/woo/werkgroepen", async (req) => {
    eenVan(req, "woo.view", "woo.manage");
    return platformVan(req).vraag("GET", "/werkgroepen?alle=1", req.persoon!);
  });

  app.post<{ Body: Werkgroep }>("/api/woo/werkgroepen", { schema: { body: WERKGROEP } }, async (req) => {
    vereis(req, "woo.manage");
    return metAudit(req, "woo.werkgroep", req.body.naam, { leden: req.body.leden.length }, () => platformVan(req).vraag("POST", "/werkgroepen", req.persoon!, req.body));
  });

  app.put<{ Params: { id: string }; Body: Werkgroep }>("/api/woo/werkgroepen/:id", { schema: { params: ID, body: WERKGROEP } }, async (req) => {
    vereis(req, "woo.manage");
    return metAudit(req, "woo.werkgroep", req.body.naam, { id: req.params.id, leden: req.body.leden.length, vervallen: req.body.vervallen ?? false }, () =>
      platformVan(req).vraag("PUT", `/werkgroepen/${req.params.id}`, req.persoon!, req.body),
    );
  });

  /**
   * Wie in een werkgroep kan: de medewerkers van de gemeente uit Keycloak, en
   * anders wie de assistent al gebruikte (zoals het platform die kent).
   */
  app.get<{ Querystring: { zoek?: string } }>(
    "/api/woo/medewerkers",
    { schema: { querystring: { type: "object", additionalProperties: false, properties: { zoek: { type: "string", maxLength: 100 } } } } },
    async (req) => {
      vereis(req, "woo.manage");
      const zoek = (req.query.zoek ?? "").trim();
      if (d.keycloak) {
        const { medewerkers, meer } = await d.keycloak.medewerkers(req.persoon!.gemeente, zoek, 50);
        return { bron: "keycloak", medewerkers: medewerkers.filter((m) => m.actief).map((m) => ({ sub: m.id, naam: m.naam || m.email || m.gebruikersnaam })), meer };
      }
      const r = await platformVan(req).vraag<{ medewerkers: { sub: string; naam?: string }[] }>("GET", "/medewerkers", req.persoon!);
      const z = zoek.toLowerCase();
      return { bron: "platform", medewerkers: r.medewerkers.filter((m) => !z || (m.naam ?? m.sub).toLowerCase().includes(z)), meer: false };
    },
  );

  // --- Instelling ---------------------------------------------------------------

  app.get("/api/woo/instellingen", async (req) => {
    eenVan(req, "woo.view", "woo.manage");
    const i = await platformVan(req).vraag<{ wooToestemmingEigenaar?: boolean }>("GET", "/gemeente/instellingen", req.persoon!);
    return { wooToestemmingEigenaar: i.wooToestemmingEigenaar === true };
  });

  app.put<{ Body: { wooToestemmingEigenaar: boolean } }>(
    "/api/woo/instellingen",
    { schema: { body: { type: "object", required: ["wooToestemmingEigenaar"], additionalProperties: false, properties: { wooToestemmingEigenaar: { type: "boolean" } } } } },
    async (req) => {
      vereis(req, "woo.manage");
      return metAudit(req, "woo.instellingen", "woo-instellingen", { ...req.body }, async () => {
        const i = await platformVan(req).vraag<{ wooToestemmingEigenaar?: boolean }>("PUT", "/gemeente/instellingen", req.persoon!, req.body);
        return { wooToestemmingEigenaar: i.wooToestemmingEigenaar === true };
      });
    },
  );
}
