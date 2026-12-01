import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppFout } from "../app.js";
import { schrijfAudit } from "../audit.js";
import type { Platform } from "../platform.js";
import { vereis } from "../toegang.js";
import type { Recht } from "../persoon.js";

/**
 * Bewaren en vernietigen (OA-ontwerp vernietigen), per gemeente:
 *
 * - Instellingen (recht bewaren.manage): mag de maker een persoonlijk stuk of
 *   een versie daarvan vernietigen, vier ogen bij vernietigingslijsten, de
 *   bewaartermijn en legal hold ook in de opslag (S3 Object Lock).
 * - Vernietigingslijsten: kandidaten zien (vernietiging.view), een lijst
 *   opstellen en uitvoeren (vernietiging.manage), beoordelen
 *   (vernietiging.approve). Na uitvoeren is de lijst de verklaring van
 *   vernietiging of overbrenging.
 *
 * Het platform toetst zelf alles opnieuw (bewaartermijn, legal hold, vier
 * ogen); het portaal is de bediening. Elke wijziging komt in de audit.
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

export async function vernietigingRoutes(app: FastifyInstance): Promise<void> {
  const d = app.diensten;

  async function audit(req: FastifyRequest, actie: string, doel: string, resultaat: "ok" | "geweigerd", details: Record<string, unknown>) {
    const p = req.persoon!;
    await schrijfAudit(d.pool, { account: p.id, email: p.email, actie, doel, ip: req.ip, resultaat, details: { gemeente: p.gemeente, ...details } });
  }

  async function metAudit<T>(req: FastifyRequest, actie: string, doel: string, details: Record<string, unknown>, werk: () => Promise<T>): Promise<T> {
    try {
      const uit = await werk();
      await audit(req, actie, doel, "ok", details);
      return uit;
    } catch (e) {
      await audit(req, actie, doel, "geweigerd", { ...details, fout: (e as Error).message });
      throw e;
    }
  }

  // --- Instellingen -----------------------------------------------------------

  app.get("/api/bewaren/instellingen", async (req) => {
    eenVan(req, "bewaren.manage", "vernietiging.view");
    return platformVan(req).vraag("GET", "/gemeente/instellingen", req.persoon!);
  });

  app.put<{ Body: Record<string, boolean> }>(
    "/api/bewaren/instellingen",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            persoonlijkVernietigen: { type: "boolean" },
            persoonlijkeVersieVernietigen: { type: "boolean" },
            vierOgen: { type: "boolean" },
            bewaartermijnInOpslag: { type: "boolean" },
          },
        },
      },
    },
    async (req) => {
      vereis(req, "bewaren.manage");
      return metAudit(req, "bewaren.instellingen", "bewaarinstellingen", { ...req.body }, () =>
        platformVan(req).vraag("PUT", "/gemeente/instellingen", req.persoon!, req.body),
      );
    },
  );

  // --- Vernietigingslijsten ---------------------------------------------------

  app.get<{ Querystring: { soort?: string } }>(
    "/api/vernietiging/kandidaten",
    { schema: { querystring: { type: "object", properties: { soort: { enum: ["vernietiging", "overbrenging"] } } } } },
    async (req) => {
      eenVan(req, "vernietiging.view", "vernietiging.manage");
      return platformVan(req).vraag("GET", `/vernietiging/kandidaten?soort=${req.query.soort ?? "vernietiging"}`, req.persoon!);
    },
  );

  app.get("/api/vernietiging/lijsten", async (req) => {
    eenVan(req, "vernietiging.view", "vernietiging.manage", "vernietiging.approve");
    return platformVan(req).vraag("GET", "/vernietigingslijsten", req.persoon!);
  });

  app.get<{ Params: { id: string } }>("/api/vernietiging/lijsten/:id", { schema: { params: ID } }, async (req) => {
    eenVan(req, "vernietiging.view", "vernietiging.manage", "vernietiging.approve");
    return platformVan(req).vraag("GET", `/vernietigingslijsten/${req.params.id}`, req.persoon!);
  });

  app.post<{ Body: { soort: "vernietiging" | "overbrenging"; objecten: string[]; toelichting?: string } }>(
    "/api/vernietiging/lijsten",
    {
      schema: {
        body: {
          type: "object",
          required: ["soort", "objecten"],
          additionalProperties: false,
          properties: {
            soort: { enum: ["vernietiging", "overbrenging"] },
            objecten: { type: "array", minItems: 1, maxItems: 2000, items: { type: "string", pattern: "^[0-9a-fA-F-]{36}$" } },
            toelichting: { type: "string", maxLength: 2000 },
          },
        },
      },
    },
    async (req) => {
      vereis(req, "vernietiging.manage");
      const details = { soort: req.body.soort, aantal: req.body.objecten.length };
      return metAudit(req, "vernietigingslijst.opgesteld", `${req.body.soort}slijst`, details, () =>
        platformVan(req).vraag("POST", "/vernietigingslijsten", req.persoon!, req.body),
      );
    },
  );

  app.post<{ Params: { id: string }; Body: { besluit: "goedkeuren" | "afwijzen"; toelichting?: string } }>(
    "/api/vernietiging/lijsten/:id/beoordeling",
    {
      schema: {
        params: ID,
        body: { type: "object", required: ["besluit"], additionalProperties: false, properties: { besluit: { enum: ["goedkeuren", "afwijzen"] }, toelichting: { type: "string", maxLength: 2000 } } },
      },
    },
    async (req) => {
      vereis(req, "vernietiging.approve");
      return metAudit(req, `vernietigingslijst.${req.body.besluit === "goedkeuren" ? "goedgekeurd" : "afgewezen"}`, `lijst ${req.params.id}`, { besluit: req.body.besluit }, () =>
        platformVan(req).vraag("POST", `/vernietigingslijsten/${req.params.id}/beoordeling`, req.persoon!, req.body),
      );
    },
  );

  app.post<{ Params: { id: string }; Body: { archiefdienst?: string; kenmerk?: string } }>(
    "/api/vernietiging/lijsten/:id/uitvoeren",
    {
      schema: {
        params: ID,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { archiefdienst: { type: "string", minLength: 2, maxLength: 200 }, kenmerk: { type: "string", minLength: 1, maxLength: 200 } },
        },
      },
    },
    async (req) => {
      vereis(req, "vernietiging.manage");
      return metAudit(req, "vernietigingslijst.uitgevoerd", `lijst ${req.params.id}`, { ...(req.body ?? {}) }, () =>
        platformVan(req).vraag("POST", `/vernietigingslijsten/${req.params.id}/uitvoeren`, req.persoon!, req.body ?? {}),
      );
    },
  );
}
