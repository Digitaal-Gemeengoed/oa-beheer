import { useState } from "react";
import {
  Alert, Button, Checkbox, FormField, FormLabel, Heading1, Heading2, Heading3, Paragraph, StatusBadge, SubtleButton,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea, Textbox,
} from "@utrecht/component-library-react";
import { api, type Ik } from "../api";
import { taal } from "../i18n";
import { foutTekst, MeldingVak, useLaden, type Melding } from "./gedeeld";

// ---------------------------------------------------------------------------
// Wat het platform teruggeeft (opendop-mini, procedures.ts; oa-contract woo.ts)
// ---------------------------------------------------------------------------

interface Persoon { sub: string; naam?: string }
type Stand = "op-tijd" | "let-op" | "te-laat" | "opgeschort" | "besloten";
interface Termijn { start: string; uiterlijk: string; verdagenTot: string; kanVerdagen: boolean; opgeschorteDagen: number; dagenOver: number; stand: Stand; uitleg: string }
interface Verzoek {
  id: string;
  dossier: string;
  dossierTitel?: string;
  kenmerk?: string | null;
  onderwerp?: string | null;
  ontvangen: string;
  stap: string;
  verdaagd: boolean;
  verdaagdReden?: string | null;
  opschortingen: { van: string; tot?: string | null; reden?: string | null }[];
  besloten?: string | null;
  afgerond?: string | null;
  coordinator?: Persoon | null;
  behandelaar?: Persoon | null;
  termijn: Termijn;
  takenOpen: number;
  takenKlaar: number;
}
interface Taak {
  id: string;
  titel: string;
  soort: string;
  status: "open" | "bezig" | "afgerond" | "geweigerd" | "vervallen";
  aan: { soort: "medewerker" | "werkgroep"; id: string; naam?: string };
  deadline?: string | null;
  objectTitel?: string | null;
  uitkomst?: string | null;
}
interface Detail extends Verzoek {
  taken: Taak[];
  logboek: { op: string; door: Persoon; soort: string; tekst: string }[];
}
interface Verwijzing { object: string; objectTitel?: string | null; status: "opgenomen" | "wacht-op-eigenaar" | "bezwaar"; eigenaar?: Persoon | null; uitkomst?: string | null }
interface Zoekslag { id: string; vraag: string; filters: Record<string, string>; bronnen: string[]; aantal: number; toegevoegd: number; op: string; door: Persoon }
const VERWIJZING: Record<Verwijzing["status"], [string, string]> = { opgenomen: ["opgenomen", "included"], "wacht-op-eigenaar": ["wacht op de eigenaar", "awaiting the owner"], bezwaar: ["bezwaar van de eigenaar", "owner objects"] };
interface Stuk {
  object: string;
  titel: string;
  via?: "dossier" | "verwijzing";
  versie: number;
  nieuwereVersie?: number | null;
  formaat?: string | null;
  ontbreekt: string[];
  beoordeling?: { beoordeling: "openbaar" | "deels-openbaar" | "niet-openbaar" | "reeds-openbaar"; status: "concept" | "bevestigd"; verouderd?: boolean; passages: { grond: string; aantal: number }[]; gronden: string[]; beoordeeldDoor: Persoon; bevestigdDoor?: Persoon | null } | null;
}
const BEOORDELING: Record<string, [string, string]> = {
  openbaar: ["openbaar", "public"],
  "deels-openbaar": ["deels openbaar", "partly public"],
  "niet-openbaar": ["niet openbaar", "not public"],
  "reeds-openbaar": ["reeds openbaar", "already public"],
};
interface Werkgroep { id: string; naam: string; omschrijving?: string | null; leden: Persoon[]; vervallen?: string | null }

const STAPPEN: Record<string, [string, string]> = {
  ontvangen: ["Ontvangen", "Received"],
  vergaren: ["Informatie vergaren", "Gathering information"],
  beoordelen: ["Beoordelen", "Assessment"],
  zienswijze: ["Zienswijzen", "Third-party views"],
  besluit: ["Besluit", "Decision"],
  openbaarmaken: ["Openbaarmaken", "Disclosure"],
  afgerond: ["Afgerond", "Closed"],
};
const STAND: Record<Stand, { status: "safe" | "warning" | "danger" | "neutral" | "valid"; t: [string, string] }> = {
  "op-tijd": { status: "safe", t: ["op tijd", "on time"] },
  "let-op": { status: "warning", t: ["let op", "attention"] },
  "te-laat": { status: "danger", t: ["termijn verstreken", "overdue"] },
  opgeschort: { status: "neutral", t: ["opgeschort", "suspended"] },
  besloten: { status: "valid", t: ["besloten", "decided"] },
};
const TAAKSTATUS: Record<Taak["status"], [string, string]> = {
  open: ["open", "open"],
  bezig: ["bezig", "in progress"],
  afgerond: ["afgerond", "done"],
  geweigerd: ["geweigerd", "declined"],
  vervallen: ["vervallen", "lapsed"],
};

const T = {
  titel: ["Woo-verzoeken", "FOI requests (Woo)"],
  intro: [
    "Een Woo-verzoek wordt behandeld in een Woo-dossier: de coördinator start de behandeling in de Office Assistent (module Workflow) met de datum van ontvangst. De beslistermijn is vier weken vanaf de dag na ontvangst; verdagen kan met twee weken, en de termijn staat stil zolang een derde een zienswijze kan geven. Valt de laatste dag in het weekend of op een feestdag, dan schuift die door naar de eerstvolgende werkdag (Algemene termijnenwet). Hier bewaak je alle verzoeken van de gemeente en beheer je de werkgroepen die taken krijgen.",
    "A Woo (Dutch FOI) request is handled in a Woo file: the coordinator starts the procedure in the Office Assistant (Workflow module) with the date of receipt. The decision period is four weeks from the day after receipt; it can be extended by two weeks, and it is suspended while a third party may give its view. If the last day falls on a weekend or public holiday, it moves to the next working day. Here you monitor all requests of the municipality and manage the work groups that receive tasks.",
  ],
  lopend: ["Lopende verzoeken", "Open requests"],
  alle: ["Ook afgeronde", "Include closed"],
  geen: ["Er lopen geen Woo-verzoeken.", "There are no open requests."],
  kenmerk: ["Kenmerk", "Reference"],
  dossier: ["Dossier", "File"],
  ontvangen: ["Ontvangen", "Received"],
  stap: ["Stap", "Step"],
  uiterlijk: ["Uiterlijk", "Deadline"],
  stand: ["Termijn", "Period"],
  taken: ["Taken", "Tasks"],
  open: ["open", "open"],
  klaar: ["klaar", "done"],
  coordinator: ["Coördinator", "Coordinator"],
  behandelaar: ["Behandelaar", "Handler"],
  onderwerp: ["Onderwerp", "Subject"],
  verdaagd: ["Verdaagd", "Extended"],
  opschortingen: ["Opgeschort", "Suspended"],
  geenTaken: ["Nog geen taken.", "No tasks yet."],
  aan: ["Aan", "Assigned to"],
  werkgroep: ["werkgroep", "work group"],
  logboek: ["Logboek", "Log"],
  afronden: ["Behandeling afronden", "Close procedure"],
  afrondenVraag: ["De behandeling afronden? Open taken vervallen.", "Close the procedure? Open tasks lapse."],
  sluiten: ["Sluiten", "Close"],
  werkgroepen: ["Werkgroepen", "Work groups"],
  werkgroepenUitleg: [
    "Een werkgroep is een afdeling of team dat taken krijgt, bijvoorbeeld informatie vergaren. Elk lid ziet de taken van de werkgroep in de assistent onder Van jou verwacht.",
    "A work group is a department or team that receives tasks, such as gathering information. Every member sees the group's tasks in the assistant under Expected of you.",
  ],
  geenWerkgroepen: ["Nog geen werkgroepen.", "No work groups yet."],
  naam: ["Naam", "Name"],
  omschrijving: ["Omschrijving (optioneel)", "Description (optional)"],
  leden: ["Leden", "Members"],
  nieuw: ["Nieuwe werkgroep", "New work group"],
  wijzig: ["Wijzigen", "Edit"],
  opslaan: ["Opslaan", "Save"],
  annuleren: ["Annuleren", "Cancel"],
  vervallen: ["Werkgroep laten vervallen", "Retire work group"],
  vervallenLabel: ["vervallen", "retired"],
  zoekMedewerker: ["Medewerker zoeken", "Find employee"],
  zoek: ["Zoeken", "Search"],
  toevoegen: ["Toevoegen", "Add"],
  verwijder: ["Weghalen", "Remove"],
  geenLeden: ["Nog geen leden.", "No members yet."],
  opgeslagen: ["Opgeslagen.", "Saved."],
  instelling: ["Instelling", "Setting"],
  toestemming: ["Vraag de eigenaar om toestemming voor een stuk in een Woo-dossier komt", "Ask the owner for permission before a record is added to a Woo file"],
  toestemmingUitleg: [
    "Neemt iemand in de assistent (module Zoeken) een stuk van een ander op in een Woo-dossier, dan krijgt de maker een taak Toestemming en wacht het stuk. Bij bezwaar beslist de behandelaar, met een reden.",
    "When someone in the assistant (Search module) adds another person's record to a Woo file, its author receives a Permission task and the record waits. If they object, the handler decides, with a reason.",
  ],
  stukken: ["Stukken en beoordeling", "Records and assessment"],
  geenStukken: ["Het dossier heeft nog geen stukken.", "The file has no records yet."],
  nietBeoordeeld: ["niet beoordeeld", "not assessed"],
  nieuweVersie: ["nieuwe versie", "new version"],
  metadataOpen: ["metadata onvolledig", "metadata incomplete"],
  concept: ["concept", "draft"],
  bevestigd: ["bevestigd", "confirmed"],
  viaVerwijzing: ["verwijzing, versie {v} vastgezet", "reference, version {v} pinned"],
  nieuwereVersie: ["nieuwere versie {v}", "newer version {v}"],
  bijEigenaar: ["Bij de eigenaar", "With the owner"],
  zoekslagen: ["Zoekslagen", "Search runs"],
  geenZoekslagen: ["Nog geen zoekslag vastgelegd.", "No search run recorded yet."],
  zoekslagUitleg: ["Hoe er is gezocht naar de documenten die onder het verzoek vallen (vastgelegd in de assistent, module Zoeken).", "How the documents covered by the request were searched for (recorded in the assistant, Search module)."],
  stukkenUitleg: ["Beoordelen, lakken en bevestigen gebeurt in de assistent (module Workflow); een ander dan wie beoordeelde, bevestigt.", "Assessing, redacting and confirming happens in the assistant (Workflow module); someone other than the assessor confirms."],
  geenRechtBeheer: ["Je kunt de verzoeken bekijken, niet beheren (recht woo.manage).", "You can view the requests, not manage them (permission woo.manage)."],
} as const;
const tt = (k: keyof typeof T): string => T[k][taal() === "en" ? 1 : 0];
const tv = (x: readonly [string, string]): string => x[taal() === "en" ? 1 : 0];
const datum = (w?: string | null) => (w ? new Date(w.length === 10 ? `${w}T12:00:00` : w).toLocaleDateString(taal() === "en" ? "en-GB" : "nl-NL") : "—");
const tijd = (w: string) => new Date(w).toLocaleString(taal() === "en" ? "en-GB" : "nl-NL", { dateStyle: "short", timeStyle: "short" });
const naam = (p?: Persoon | null) => p?.naam ?? p?.sub ?? "—";

export function Woo({ ik }: { ik: Ik }) {
  const kan = new Set(ik.rechten).has("woo.manage");
  const [melding, setMelding] = useState<Melding>(null);
  return (
    <>
      <Heading1>{tt("titel")}</Heading1>
      <Paragraph>{tt("intro")}</Paragraph>
      <MeldingVak m={melding} />
      {!kan && <Paragraph><small>{tt("geenRechtBeheer")}</small></Paragraph>}
      <Verzoeken kan={kan} melding={setMelding} />
      <Werkgroepen kan={kan} melding={setMelding} />
      <Instelling kan={kan} melding={setMelding} />
    </>
  );
}

function Verzoeken({ kan, melding }: { kan: boolean; melding: (m: Melding) => void }) {
  const [alle, setAlle] = useState(false);
  const l = useLaden(() => api<{ procedures: Verzoek[] }>("GET", `/api/woo/verzoeken?status=${alle ? "alle" : "open"}`));
  const [open, setOpen] = useState<string | null>(null);
  const lijst = l.data?.procedures ?? [];
  // De meest dringende bovenaan: te laat, dan let op, dan op volgorde van de uiterste datum.
  const volgorde: Record<Stand, number> = { "te-laat": 0, "let-op": 1, "op-tijd": 2, opgeschort: 3, besloten: 4 };
  const gesorteerd = [...lijst].sort((a, b) => Number(!!a.afgerond) - Number(!!b.afgerond) || volgorde[a.termijn.stand] - volgorde[b.termijn.stand] || a.termijn.uiterlijk.localeCompare(b.termijn.uiterlijk));
  const telling = (s: Stand) => lijst.filter((x) => !x.afgerond && x.termijn.stand === s).length;
  return (
    <section>
      <Heading2>{tt("lopend")}</Heading2>
      {l.data && (
        <div className="ab-kaarten">
          {(["te-laat", "let-op", "op-tijd", "opgeschort", "besloten"] as Stand[]).map((s) => (
            <div key={s} className="ab-kaart">
              <div className="ab-kaart-getal">{telling(s)}</div>
              <StatusBadge status={STAND[s].status}>{tv(STAND[s].t)}</StatusBadge>
            </div>
          ))}
        </div>
      )}
      <FormField type="checkbox" label={<FormLabel htmlFor="woo-alle" type="checkbox">{tt("alle")}</FormLabel>}>
        <Checkbox id="woo-alle" checked={alle} onChange={(e) => { setAlle(e.target.checked); setTimeout(l.herlaad, 0); }} />
      </FormField>
      {l.fout && <Alert type="error"><Paragraph>{l.fout}</Paragraph></Alert>}
      {l.data && !lijst.length && <Paragraph>{tt("geen")}</Paragraph>}
      {lijst.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>{tt("kenmerk")}</TableHeaderCell>
              <TableHeaderCell>{tt("dossier")}</TableHeaderCell>
              <TableHeaderCell>{tt("ontvangen")}</TableHeaderCell>
              <TableHeaderCell>{tt("stap")}</TableHeaderCell>
              <TableHeaderCell>{tt("uiterlijk")}</TableHeaderCell>
              <TableHeaderCell>{tt("stand")}</TableHeaderCell>
              <TableHeaderCell>{tt("taken")}</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {gesorteerd.map((v) => (
              <TableRow key={v.id}>
                <TableCell>
                  <button type="button" className="ab-linkknop" aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)}>
                    {v.kenmerk || v.id.slice(0, 8)}
                  </button>
                </TableCell>
                <TableCell>{v.dossierTitel ?? "—"}</TableCell>
                <TableCell>{datum(v.ontvangen)}</TableCell>
                <TableCell>{STAPPEN[v.stap] ? tv(STAPPEN[v.stap]!) : v.stap}</TableCell>
                <TableCell>{v.afgerond ? "—" : datum(v.termijn.uiterlijk)}{v.verdaagd && !v.afgerond ? ` (${tt("verdaagd").toLowerCase()})` : ""}</TableCell>
                <TableCell>{v.afgerond ? <StatusBadge status="neutral">{tv(STAPPEN.afgerond!)}</StatusBadge> : <StatusBadge status={STAND[v.termijn.stand].status}>{tv(STAND[v.termijn.stand].t)}</StatusBadge>}</TableCell>
                <TableCell>{v.takenOpen} {tt("open")} · {v.takenKlaar} {tt("klaar")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {open && <VerzoekDetail key={open} id={open} kan={kan} melding={melding} sluit={() => setOpen(null)} naWijziging={l.herlaad} />}
    </section>
  );
}

function VerzoekDetail({ id, kan, melding, sluit, naWijziging }: { id: string; kan: boolean; melding: (m: Melding) => void; sluit: () => void; naWijziging: () => void }) {
  const d = useLaden(() => api<Detail>("GET", `/api/woo/verzoeken/${id}`));
  const [bezig, setBezig] = useState(false);
  const afronden = async () => {
    if (!confirm(tt("afrondenVraag"))) return;
    setBezig(true);
    try {
      await api("POST", `/api/woo/verzoeken/${id}/afronden`, {});
      melding({ soort: "ok", tekst: tt("opgeslagen") });
      d.herlaad();
      naWijziging();
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    } finally {
      setBezig(false);
    }
  };
  if (d.fout) return <Alert type="error"><Paragraph>{d.fout}</Paragraph></Alert>;
  const v = d.data;
  if (!v) return null;
  return (
    <div className="ab-formulier ab-breed" role="region" aria-label={v.kenmerk ?? v.id}>
      <div className="ab-paginakop">
        <Heading3>{v.kenmerk ?? v.id.slice(0, 8)} · {v.dossierTitel ?? ""}</Heading3>
        <SubtleButton onClick={sluit}>{tt("sluiten")}</SubtleButton>
      </div>
      {v.onderwerp && <Paragraph>{v.onderwerp}</Paragraph>}
      <Paragraph>
        {!v.afgerond && <StatusBadge status={STAND[v.termijn.stand].status}>{tv(STAND[v.termijn.stand].t)}</StatusBadge>} {v.afgerond ? `${tv(STAPPEN.afgerond!)} ${datum(v.afgerond)}.` : v.termijn.uitleg}
      </Paragraph>
      <dl className="ab-gegevens">
        <dt>{tt("ontvangen")}</dt><dd>{datum(v.ontvangen)}</dd>
        <dt>{tt("stap")}</dt><dd>{STAPPEN[v.stap] ? tv(STAPPEN[v.stap]!) : v.stap}</dd>
        <dt>{tt("coordinator")}</dt><dd>{naam(v.coordinator)}</dd>
        {v.behandelaar && <><dt>{tt("behandelaar")}</dt><dd>{naam(v.behandelaar)}</dd></>}
        {v.verdaagd && <><dt>{tt("verdaagd")}</dt><dd>{v.verdaagdReden}</dd></>}
        {v.opschortingen.length > 0 && <><dt>{tt("opschortingen")}</dt><dd>{v.opschortingen.map((o) => `${datum(o.van)} – ${o.tot ? datum(o.tot) : "…"}${o.reden ? ` (${o.reden})` : ""}`).join("; ")}</dd></>}
      </dl>
      <Stukken id={id} />
      <Heading3>{tt("taken")}</Heading3>
      {!v.taken.length ? (
        <Paragraph>{tt("geenTaken")}</Paragraph>
      ) : (
        <Table>
          <TableBody>
            {v.taken.map((t) => (
              <TableRow key={t.id}>
                <TableCell>{t.titel}{t.objectTitel ? <div className="ab-klein">{t.objectTitel}</div> : null}</TableCell>
                <TableCell>{t.aan.soort === "werkgroep" ? `${tt("werkgroep")} ` : ""}{t.aan.naam ?? t.aan.id}</TableCell>
                <TableCell>{datum(t.deadline)}</TableCell>
                <TableCell>
                  <StatusBadge status={t.status === "afgerond" ? "valid" : t.status === "geweigerd" ? "danger" : t.status === "vervallen" ? "neutral" : "warning"}>{tv(TAAKSTATUS[t.status])}</StatusBadge>
                  {t.uitkomst && <div className="ab-klein">{t.uitkomst}</div>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <details>
        <summary>{tt("logboek")} ({v.logboek.length})</summary>
        <ul className="ab-logboek">
          {v.logboek.map((l, i) => (
            <li key={i}><span className="ab-klein">{tijd(l.op)} · {naam(l.door)}</span> {l.tekst}</li>
          ))}
        </ul>
      </details>
      {kan && !v.afgerond && (
        <div className="ab-knoppen">
          <Button appearance="secondary-action-button" disabled={bezig} onClick={() => void afronden()}>{tt("afronden")}</Button>
        </div>
      )}
    </div>
  );
}

function Stukken({ id }: { id: string }) {
  const s = useLaden(() => api<{ stukken: Stuk[]; verwijzingen?: Verwijzing[] }>("GET", `/api/woo/verzoeken/${id}/stukken`));
  const z = useLaden(() => api<{ zoekslagen: Zoekslag[] }>("GET", `/api/woo/verzoeken/${id}/zoekslagen`));
  const lijst = s.data?.stukken ?? [];
  const wachtend = (s.data?.verwijzingen ?? []).filter((v) => v.status !== "opgenomen");
  return (
    <>
      <Heading3>{tt("stukken")}</Heading3>
      <Paragraph><small>{tt("stukkenUitleg")}</small></Paragraph>
      {s.fout && <Alert type="error"><Paragraph>{s.fout}</Paragraph></Alert>}
      {s.data && !lijst.length && <Paragraph>{tt("geenStukken")}</Paragraph>}
      {lijst.length > 0 && (
        <Table>
          <TableBody>
            {lijst.map((x) => {
              const b = x.beoordeling;
              const gronden = b ? [...new Set([...b.passages.map((q) => q.grond), ...b.gronden])].join(", ") : "";
              return (
                <TableRow key={x.object}>
                  <TableCell>
                    {x.titel}{x.formaat ? <span className="ab-klein"> · {x.formaat}</span> : null}
                    {x.via === "verwijzing" && <div className="ab-klein">{tt("viaVerwijzing").replace("{v}", String(x.versie))}{x.nieuwereVersie ? ` · ${tt("nieuwereVersie").replace("{v}", String(x.nieuwereVersie))}` : ""}</div>}
                    {x.ontbreekt.length > 0 && <div className="ab-klein">{tt("metadataOpen")}</div>}
                  </TableCell>
                  <TableCell>{!b ? <StatusBadge status="neutral">{tt("nietBeoordeeld")}</StatusBadge> : b.verouderd ? <StatusBadge status="warning">{tt("nieuweVersie")}</StatusBadge> : tv(BEOORDELING[b.beoordeling]!)}</TableCell>
                  <TableCell>{gronden}</TableCell>
                  <TableCell>{b && !b.verouderd && <StatusBadge status={b.status === "bevestigd" ? "valid" : "warning"}>{tt(b.status)}</StatusBadge>}{b && <div className="ab-klein">{naam(b.status === "bevestigd" ? b.bevestigdDoor : b.beoordeeldDoor)}</div>}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {wachtend.length > 0 && (
        <>
          <Heading3>{tt("bijEigenaar")}</Heading3>
          <ul className="ab-logboek">
            {wachtend.map((v) => (
              <li key={v.object}>{v.objectTitel ?? v.object} · {tv(VERWIJZING[v.status])}{v.eigenaar ? ` (${naam(v.eigenaar)})` : ""}{v.uitkomst ? `: ${v.uitkomst}` : ""}</li>
            ))}
          </ul>
        </>
      )}
      <Heading3>{tt("zoekslagen")}</Heading3>
      <Paragraph><small>{tt("zoekslagUitleg")}</small></Paragraph>
      {z.data && !z.data.zoekslagen.length && <Paragraph>{tt("geenZoekslagen")}</Paragraph>}
      {z.data && z.data.zoekslagen.length > 0 && (
        <ul className="ab-logboek">
          {z.data.zoekslagen.map((q) => (
            <li key={q.id}>
              <span className="ab-klein">{tijd(q.op)} · {naam(q.door)}</span> “{q.vraag}”{Object.keys(q.filters).length ? ` (${Object.entries(q.filters).map(([k, w]) => `${k}: ${w}`).join(", ")})` : ""} · {q.bronnen.join(", ")} · {q.aantal} / {q.toegevoegd}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Werkgroepen({ kan, melding }: { kan: boolean; melding: (m: Melding) => void }) {
  const l = useLaden(() => api<{ werkgroepen: Werkgroep[] }>("GET", "/api/woo/werkgroepen"));
  const [bewerk, setBewerk] = useState<Werkgroep | "nieuw" | null>(null);
  const lijst = l.data?.werkgroepen ?? [];
  return (
    <section>
      <Heading2>{tt("werkgroepen")}</Heading2>
      <Paragraph>{tt("werkgroepenUitleg")}</Paragraph>
      {l.fout && <Alert type="error"><Paragraph>{l.fout}</Paragraph></Alert>}
      {l.data && !lijst.length && <Paragraph>{tt("geenWerkgroepen")}</Paragraph>}
      {lijst.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>{tt("naam")}</TableHeaderCell>
              <TableHeaderCell>{tt("leden")}</TableHeaderCell>
              <TableHeaderCell />
            </TableRow>
          </TableHeader>
          <TableBody>
            {lijst.map((w) => (
              <TableRow key={w.id}>
                <TableCell>
                  {w.naam} {w.vervallen && <StatusBadge status="neutral">{tt("vervallenLabel")}</StatusBadge>}
                  {w.omschrijving && <div className="ab-klein">{w.omschrijving}</div>}
                </TableCell>
                <TableCell>{w.leden.map((m) => naam(m)).join(", ") || "—"}</TableCell>
                <TableCell>{kan && <SubtleButton onClick={() => setBewerk(w)}>{tt("wijzig")}</SubtleButton>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {kan && !bewerk && <Button appearance="secondary-action-button" onClick={() => setBewerk("nieuw")}>{tt("nieuw")}</Button>}
      {kan && bewerk && (
        <WerkgroepFormulier
          key={bewerk === "nieuw" ? "nieuw" : bewerk.id}
          w={bewerk === "nieuw" ? null : bewerk}
          melding={melding}
          klaar={(gewijzigd) => { setBewerk(null); if (gewijzigd) l.herlaad(); }}
        />
      )}
    </section>
  );
}

function WerkgroepFormulier({ w, melding, klaar }: { w: Werkgroep | null; melding: (m: Melding) => void; klaar: (gewijzigd: boolean) => void }) {
  const [naamW, setNaam] = useState(w?.naam ?? "");
  const [omschrijving, setOmschrijving] = useState(w?.omschrijving ?? "");
  const [leden, setLeden] = useState<Persoon[]>(w?.leden ?? []);
  const [vervallen, setVervallen] = useState(!!w?.vervallen);
  const [zoek, setZoek] = useState("");
  const [gevonden, setGevonden] = useState<Persoon[] | null>(null);
  const [bezig, setBezig] = useState(false);
  const zoekNu = async () => {
    try {
      setGevonden((await api<{ medewerkers: Persoon[] }>("GET", `/api/woo/medewerkers?zoek=${encodeURIComponent(zoek.trim())}`)).medewerkers);
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    }
  };
  const opslaan = async () => {
    setBezig(true);
    try {
      const lijf = { naam: naamW.trim(), omschrijving: omschrijving.trim() || null, leden, ...(w ? { vervallen } : {}) };
      await api(w ? "PUT" : "POST", w ? `/api/woo/werkgroepen/${w.id}` : "/api/woo/werkgroepen", lijf);
      melding({ soort: "ok", tekst: tt("opgeslagen") });
      klaar(true);
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    } finally {
      setBezig(false);
    }
  };
  return (
    <div className="ab-formulier">
      <Heading3>{w ? w.naam : tt("nieuw")}</Heading3>
      <FormField label={<FormLabel htmlFor="wg-naam">{tt("naam")}</FormLabel>}>
        <Textbox id="wg-naam" value={naamW} maxLength={100} onChange={(e) => setNaam(e.target.value)} />
      </FormField>
      <FormField label={<FormLabel htmlFor="wg-oms">{tt("omschrijving")}</FormLabel>}>
        <Textarea id="wg-oms" rows={2} value={omschrijving} maxLength={500} onChange={(e) => setOmschrijving(e.target.value)} />
      </FormField>
      <div>
        <strong>{tt("leden")}</strong>
        {!leden.length ? (
          <Paragraph><small>{tt("geenLeden")}</small></Paragraph>
        ) : (
          <ul className="ab-ledenlijst">
            {leden.map((m) => (
              <li key={m.sub}>
                {naam(m)} <SubtleButton onClick={() => setLeden(leden.filter((x) => x.sub !== m.sub))}>{tt("verwijder")}</SubtleButton>
              </li>
            ))}
          </ul>
        )}
      </div>
      <FormField label={<FormLabel htmlFor="wg-zoek">{tt("zoekMedewerker")}</FormLabel>}>
        <div className="ab-knoppen">
          <Textbox id="wg-zoek" value={zoek} onChange={(e) => setZoek(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void zoekNu()} />
          <SubtleButton onClick={() => void zoekNu()}>{tt("zoek")}</SubtleButton>
        </div>
      </FormField>
      {gevonden && (
        <ul className="ab-ledenlijst">
          {gevonden.filter((m) => !leden.some((x) => x.sub === m.sub)).map((m) => (
            <li key={m.sub}>
              {naam(m)} <SubtleButton onClick={() => setLeden([...leden, m])}>{tt("toevoegen")}</SubtleButton>
            </li>
          ))}
        </ul>
      )}
      {w && (
        <FormField type="checkbox" label={<FormLabel htmlFor="wg-verv" type="checkbox">{tt("vervallen")}</FormLabel>}>
          <Checkbox id="wg-verv" checked={vervallen} onChange={(e) => setVervallen(e.target.checked)} />
        </FormField>
      )}
      <div className="ab-knoppen">
        <Button appearance="primary-action-button" disabled={bezig || !naamW.trim()} onClick={() => void opslaan()}>{tt("opslaan")}</Button>
        <SubtleButton onClick={() => klaar(false)}>{tt("annuleren")}</SubtleButton>
      </div>
    </div>
  );
}

function Instelling({ kan, melding }: { kan: boolean; melding: (m: Melding) => void }) {
  const { data, fout, herlaad } = useLaden(() => api<{ wooToestemmingEigenaar: boolean }>("GET", "/api/woo/instellingen"));
  const zet = async (w: boolean) => {
    try {
      await api("PUT", "/api/woo/instellingen", { wooToestemmingEigenaar: w });
      melding({ soort: "ok", tekst: tt("opgeslagen") });
      herlaad();
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    }
  };
  return (
    <section>
      <Heading2>{tt("instelling")}</Heading2>
      {fout && <Alert type="error"><Paragraph>{fout}</Paragraph></Alert>}
      {data && (
        <FormField type="checkbox" label={<FormLabel htmlFor="woo-toest" type="checkbox">{tt("toestemming")}</FormLabel>} description={tt("toestemmingUitleg")}>
          <Checkbox id="woo-toest" checked={data.wooToestemmingEigenaar} disabled={!kan} onChange={(e) => void zet(e.target.checked)} />
        </FormField>
      )}
    </section>
  );
}
