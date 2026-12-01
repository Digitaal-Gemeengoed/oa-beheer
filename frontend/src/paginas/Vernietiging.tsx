import { useState } from "react";
import {
  Alert, Button, Checkbox, FormField, FormLabel, Heading1, Heading2, Heading3, Paragraph, SubtleButton,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Textarea, Textbox,
} from "@utrecht/component-library-react";
import { api, type Ik } from "../api";
import { taal } from "../i18n";
import { foutTekst, MeldingVak, useLaden, type Melding } from "./gedeeld";

// ---------------------------------------------------------------------------
// Wat het platform teruggeeft (opendop-mini, vernietigen.ts; oa-contract)
// ---------------------------------------------------------------------------

interface Instellingen {
  persoonlijkVernietigen: boolean;
  persoonlijkeVersieVernietigen: boolean;
  vierOgen: boolean;
  bewaartermijnInOpslag: boolean;
}
interface Regel {
  object: string;
  objecttype: string;
  titel?: string | null;
  resultaat: string;
  klasse: string;
  waardering: string;
  archiefactiedatum?: string | null;
  uitkomst?: "vernietigd" | "overgebracht" | "overgeslagen" | null;
  reden?: string | null;
  op?: string | null;
}
interface Lijst {
  id: string;
  soort: "vernietiging" | "overbrenging";
  status: "concept" | "goedgekeurd" | "afgewezen" | "uitgevoerd";
  toelichting?: string | null;
  opgesteld: string;
  opgesteldDoor: { sub: string; naam?: string };
  beoordeeld?: string | null;
  beoordeeldDoor?: { sub: string; naam?: string } | null;
  beoordeling?: string | null;
  uitgevoerd?: string | null;
  archiefdienst?: string | null;
  kenmerk?: string | null;
  regels: Regel[];
}
type Soort = Lijst["soort"];

const T = {
  titel: ["Bewaren en vernietigen", "Retention and destruction"],
  intro: [
    "Zakelijke stukken worden vernietigd na de bewaartermijn (waardering vernietigen) of overgebracht naar een archiefdienst (blijvend bewaren), altijd via een lijst die informatiebeheer opstelt en een ander goedkeurt. Van een vernietigd of overgebracht stuk blijft in het platform alleen de identificatie over: inhoud en versies gaan uit de opslag, de sleutel wordt vernietigd (ook back-ups worden onleesbaar), metadata gaat weg en de details in het logboek worden afgeschermd. Een uitgevoerde lijst is de verklaring van vernietiging of overbrenging. Stukken met een legal hold komen niet op een lijst.",
    "Business records are destroyed after the retention period (appraisal: destroy) or transferred to an archive service (permanent retention), always through a list drawn up by records management and approved by someone else. Of a destroyed or transferred record only the identifier remains in the platform: content and versions leave storage, the key is destroyed (backups become unreadable too), metadata is removed and the details in the log are shielded. An executed list is the certificate of destruction or transfer. Records under legal hold are never put on a list.",
  ],
  instellingen: ["Instellingen voor deze gemeente", "Settings for this municipality"],
  pv: ["Medewerkers mogen een persoonlijk stuk vernietigen", "Staff may destroy a personal record"],
  pvv: ["Medewerkers mogen één versie van een persoonlijk stuk vernietigen", "Staff may destroy one version of a personal record"],
  vo: ["Vier ogen: een ander dan de opsteller keurt een lijst goed", "Four eyes: someone other than the author approves a list"],
  bo: ["Bewaartermijn en legal hold ook in de opslag zetten (S3 Object Lock)", "Also set retention and legal hold in storage (S3 Object Lock)"],
  boUitleg: ["Dan weigert ook de opslag zelf te verwijderen zolang de termijn loopt of een legal hold geldt.", "Then storage itself also refuses deletion while the period runs or a legal hold applies."],
  opgeslagen: ["Opgeslagen.", "Saved."],
  kandidaten: ["Wat nu kan", "Eligible now"],
  vernietiging: ["Vernietigen", "Destroy"],
  overbrenging: ["Overbrengen", "Transfer"],
  geenKandidaten: ["Er zijn nu geen stukken die op een lijst kunnen.", "There are no records that can go on a list right now."],
  stuk: ["Stuk", "Record"],
  klasse: ["Klasse", "Class"],
  bewarenTot: ["Bewaren tot", "Retain until"],
  toelichting: ["Toelichting (optioneel)", "Note (optional)"],
  opstellen: ["Lijst opstellen", "Draw up list"],
  gekozen: ["gekozen", "selected"],
  alles: ["Alles kiezen", "Select all"],
  lijsten: ["Lijsten", "Lists"],
  geenLijsten: ["Nog geen lijsten.", "No lists yet."],
  status: ["Status", "Status"],
  concept: ["ter beoordeling", "awaiting review"],
  goedgekeurd: ["goedgekeurd", "approved"],
  afgewezen: ["afgewezen", "rejected"],
  uitgevoerd: ["uitgevoerd", "executed"],
  opgesteldDoor: ["Opgesteld door", "Drawn up by"],
  beoordeeldDoor: ["Beoordeeld door", "Reviewed by"],
  goedkeuren: ["Goedkeuren", "Approve"],
  afwijzen: ["Afwijzen", "Reject"],
  uitvoeren: ["Uitvoeren", "Execute"],
  uitvoerenUitleg: ["Elk stuk wordt nog eens getoetst (bewaartermijn, legal hold). Wat niet meer mag, wordt overgeslagen met de reden. Dit kan niet ongedaan worden gemaakt.", "Each record is checked again (retention, legal hold). What is no longer allowed is skipped with the reason. This cannot be undone."],
  archiefdienst: ["Archiefdienst", "Archive service"],
  kenmerk: ["Kenmerk van de overbrenging", "Transfer reference"],
  overbrengenUitleg: ["Voer pas uit als de archiefdienst de stukken heeft ontvangen; daarna gaat het eigen exemplaar weg.", "Only execute once the archive service has received the records; then the own copy is removed."],
  verklaring: ["Verklaring", "Certificate"],
  verklaringVan: ["Verklaring van", "Certificate of"],
  afdrukken: ["Afdrukken", "Print"],
  uitkomst: ["Uitkomst", "Outcome"],
  stukken: ["stukken", "records"],
  geenRechtInstellingen: ["Je kunt de instellingen bekijken, niet wijzigen (recht bewaren.manage).", "You can view the settings, not change them (permission bewaren.manage)."],
} as const;
const tt = (k: keyof typeof T): string => T[k][taal() === "en" ? 1 : 0];
const datum = (w?: string | null) => (w ? new Date(w).toLocaleDateString(taal() === "en" ? "en-GB" : "nl-NL") : "—");
const kort = (id: string) => id.slice(0, 8);

export function Vernietiging({ ik }: { ik: Ik }) {
  const r = new Set(ik.rechten);
  const [melding, setMelding] = useState<Melding>(null);
  const zieLijsten = r.has("vernietiging.view") || r.has("vernietiging.manage") || r.has("vernietiging.approve");
  return (
    <>
      <Heading1>{tt("titel")}</Heading1>
      <Paragraph>{tt("intro")}</Paragraph>
      <MeldingVak m={melding} />
      <InstellingenBlok kan={r.has("bewaren.manage")} melding={setMelding} />
      {zieLijsten && <Lijsten ik={ik} melding={setMelding} />}
    </>
  );
}

function InstellingenBlok({ kan, melding }: { kan: boolean; melding: (m: Melding) => void }) {
  const { data, fout, herlaad } = useLaden(() => api<Instellingen>("GET", "/api/bewaren/instellingen"));
  const zet = async (k: keyof Instellingen, w: boolean) => {
    try {
      await api("PUT", "/api/bewaren/instellingen", { [k]: w });
      melding({ soort: "ok", tekst: tt("opgeslagen") });
      herlaad();
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    }
  };
  return (
    <section>
      <Heading2>{tt("instellingen")}</Heading2>
      {fout && <Alert type="error"><Paragraph>{fout}</Paragraph></Alert>}
      {!kan && data && <Paragraph><small>{tt("geenRechtInstellingen")}</small></Paragraph>}
      {data &&
        (["persoonlijkVernietigen", "persoonlijkeVersieVernietigen", "vierOgen", "bewaartermijnInOpslag"] as const).map((k) => (
          <FormField key={k} type="checkbox" label={<FormLabel htmlFor={`bi-${k}`} type="checkbox">{tt(({ persoonlijkVernietigen: "pv", persoonlijkeVersieVernietigen: "pvv", vierOgen: "vo", bewaartermijnInOpslag: "bo" } as const)[k])}</FormLabel>} description={k === "bewaartermijnInOpslag" ? tt("boUitleg") : undefined}>
            <Checkbox id={`bi-${k}`} checked={data[k]} disabled={!kan} onChange={(e) => void zet(k, e.target.checked)} />
          </FormField>
        ))}
    </section>
  );
}

function Lijsten({ ik, melding }: { ik: Ik; melding: (m: Melding) => void }) {
  const r = new Set(ik.rechten);
  const [soort, setSoort] = useState<Soort>("vernietiging");
  const k = useLaden(() => api<{ kandidaten: Regel[] }>("GET", `/api/vernietiging/kandidaten?soort=${soort}`));
  const l = useLaden(() => api<{ lijsten: Lijst[] }>("GET", "/api/vernietiging/lijsten"));
  const [kies, setKies] = useState<Set<string>>(new Set());
  const [toelichting, setToelichting] = useState("");
  const [bezig, setBezig] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const herlaad = () => (k.herlaad(), l.herlaad());

  const wissel = (s: Soort) => {
    setSoort(s);
    setKies(new Set());
    setTimeout(k.herlaad, 0);
  };
  const stelOp = async () => {
    setBezig(true);
    try {
      await api("POST", "/api/vernietiging/lijsten", { soort, objecten: [...kies], ...(toelichting.trim() ? { toelichting: toelichting.trim() } : {}) });
      setKies(new Set());
      setToelichting("");
      melding({ soort: "ok", tekst: tt("opgeslagen") });
      herlaad();
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    } finally {
      setBezig(false);
    }
  };
  const kandidaten = k.data?.kandidaten ?? [];
  return (
    <>
      <section>
        <Heading2>{tt("kandidaten")}</Heading2>
        <div className="ab-rij">
          <SubtleButton aria-pressed={soort === "vernietiging"} onClick={() => wissel("vernietiging")}>{tt("vernietiging")}</SubtleButton>
          <SubtleButton aria-pressed={soort === "overbrenging"} onClick={() => wissel("overbrenging")}>{tt("overbrenging")}</SubtleButton>
        </div>
        {k.fout && <Alert type="error"><Paragraph>{k.fout}</Paragraph></Alert>}
        {k.data && !kandidaten.length && <Paragraph>{tt("geenKandidaten")}</Paragraph>}
        {kandidaten.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>
                    {r.has("vernietiging.manage") && (
                      <Checkbox aria-label={tt("alles")} checked={kies.size === kandidaten.length} onChange={(e) => setKies(e.target.checked ? new Set(kandidaten.map((x) => x.object)) : new Set())} />
                    )}
                  </TableHeaderCell>
                  <TableHeaderCell>{tt("stuk")}</TableHeaderCell>
                  <TableHeaderCell>{tt("klasse")}</TableHeaderCell>
                  <TableHeaderCell>{tt("bewarenTot")}</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {kandidaten.map((x) => (
                  <TableRow key={x.object}>
                    <TableCell>
                      {r.has("vernietiging.manage") && (
                        <Checkbox aria-label={x.titel ?? x.object} checked={kies.has(x.object)} onChange={(e) => {
                          const n = new Set(kies);
                          if (e.target.checked) n.add(x.object); else n.delete(x.object);
                          setKies(n);
                        }} />
                      )}
                    </TableCell>
                    <TableCell>{x.titel ?? "—"}<br /><small><code>{kort(x.object)}</code> · {x.objecttype}</small></TableCell>
                    <TableCell>{x.resultaat} · {x.klasse}</TableCell>
                    <TableCell>{x.waardering === "blijvend-bewaren" ? "blijvend" : datum(x.archiefactiedatum)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {r.has("vernietiging.manage") && (
              <>
                <FormField label={<FormLabel htmlFor="vl-toel">{tt("toelichting")}</FormLabel>}>
                  <Textarea id="vl-toel" rows={2} maxLength={2000} value={toelichting} onChange={(e) => setToelichting(e.target.value)} />
                </FormField>
                <Button appearance="primary-action-button" disabled={!kies.size || bezig} onClick={() => void stelOp()}>
                  {tt("opstellen")} ({kies.size} {tt("gekozen")})
                </Button>
              </>
            )}
          </>
        )}
      </section>
      <section>
        <Heading2>{tt("lijsten")}</Heading2>
        {l.fout && <Alert type="error"><Paragraph>{l.fout}</Paragraph></Alert>}
        {l.data && !l.data.lijsten.length && <Paragraph>{tt("geenLijsten")}</Paragraph>}
        {l.data?.lijsten.map((x) => (
          <LijstBlok key={x.id} lijst={x} ik={ik} open={open === x.id} wissel={() => setOpen(open === x.id ? null : x.id)} melding={melding} herlaad={herlaad} />
        ))}
      </section>
    </>
  );
}

function LijstBlok({ lijst, ik, open, wissel, melding, herlaad }: { lijst: Lijst; ik: Ik; open: boolean; wissel: () => void; melding: (m: Melding) => void; herlaad: () => void }) {
  const r = new Set(ik.rechten);
  const [toel, setToel] = useState("");
  const [archiefdienst, setArchiefdienst] = useState("");
  const [kenmerk, setKenmerk] = useState("");
  const [bezig, setBezig] = useState(false);
  const doe = async (pad: string, lijf: unknown) => {
    setBezig(true);
    try {
      await api("POST", `/api/vernietiging/lijsten/${lijst.id}/${pad}`, lijf);
      melding({ soort: "ok", tekst: tt("opgeslagen") });
      herlaad();
    } catch (e) {
      melding({ soort: "fout", tekst: foutTekst(e) });
    } finally {
      setBezig(false);
    }
  };
  const naam = (w?: { sub: string; naam?: string } | null) => w?.naam ?? w?.sub ?? "—";
  return (
    <article className="ab-kaart">
      <Heading3>
        {tt(lijst.soort)} · {lijst.regels.length} {tt("stukken")} · {tt(lijst.status)}
      </Heading3>
      <Paragraph>
        <small>
          {tt("opgesteldDoor")} {naam(lijst.opgesteldDoor)} ({datum(lijst.opgesteld)})
          {lijst.beoordeeld && <> · {tt("beoordeeldDoor")} {naam(lijst.beoordeeldDoor)} ({datum(lijst.beoordeeld)})</>}
          {lijst.uitgevoerd && <> · {tt("uitgevoerd")} {datum(lijst.uitgevoerd)}</>}
          {lijst.archiefdienst && <> · {lijst.archiefdienst}, {lijst.kenmerk}</>}
        </small>
      </Paragraph>
      {lijst.toelichting && <Paragraph>{lijst.toelichting}</Paragraph>}
      {lijst.beoordeling && <Paragraph><em>{lijst.beoordeling}</em></Paragraph>}
      <SubtleButton onClick={wissel}>{lijst.status === "uitgevoerd" ? tt("verklaring") : tt("stukken")}</SubtleButton>
      {open && <Verklaring lijst={lijst} />}

      {lijst.status === "concept" && r.has("vernietiging.approve") && (
        <div className="ab-kader">
          <FormField label={<FormLabel htmlFor={`b-${lijst.id}`}>{tt("toelichting")}</FormLabel>}>
            <Textarea id={`b-${lijst.id}`} rows={2} value={toel} onChange={(e) => setToel(e.target.value)} />
          </FormField>
          <div className="ab-rij">
            <Button appearance="primary-action-button" disabled={bezig} onClick={() => void doe("beoordeling", { besluit: "goedkeuren", ...(toel.trim() ? { toelichting: toel.trim() } : {}) })}>{tt("goedkeuren")}</Button>
            <Button appearance="secondary-action-button" disabled={bezig} onClick={() => void doe("beoordeling", { besluit: "afwijzen", ...(toel.trim() ? { toelichting: toel.trim() } : {}) })}>{tt("afwijzen")}</Button>
          </div>
        </div>
      )}
      {lijst.status === "goedgekeurd" && r.has("vernietiging.manage") && (
        <div className="ab-kader">
          <Paragraph><small>{lijst.soort === "overbrenging" ? tt("overbrengenUitleg") : ""} {tt("uitvoerenUitleg")}</small></Paragraph>
          {lijst.soort === "overbrenging" && (
            <>
              <FormField label={<FormLabel htmlFor={`ad-${lijst.id}`}>{tt("archiefdienst")}</FormLabel>}>
                <Textbox id={`ad-${lijst.id}`} value={archiefdienst} onChange={(e) => setArchiefdienst(e.target.value)} />
              </FormField>
              <FormField label={<FormLabel htmlFor={`km-${lijst.id}`}>{tt("kenmerk")}</FormLabel>}>
                <Textbox id={`km-${lijst.id}`} value={kenmerk} onChange={(e) => setKenmerk(e.target.value)} />
              </FormField>
            </>
          )}
          <Button
            appearance="primary-action-button"
            disabled={bezig || (lijst.soort === "overbrenging" && (archiefdienst.trim().length < 2 || !kenmerk.trim()))}
            onClick={() => void doe("uitvoeren", lijst.soort === "overbrenging" ? { archiefdienst: archiefdienst.trim(), kenmerk: kenmerk.trim() } : {})}
          >
            {tt("uitvoeren")}
          </Button>
        </div>
      )}
    </article>
  );
}

/** De regels; na uitvoeren de verklaring van vernietiging of overbrenging (zonder titels), om af te drukken. */
function Verklaring({ lijst }: { lijst: Lijst }) {
  return (
    <div className="ab-verklaring">
      {lijst.status === "uitgevoerd" && (
        <>
          <Heading3>{tt("verklaringVan")} {tt(lijst.soort).toLowerCase()} · {datum(lijst.uitgevoerd)}</Heading3>
          <SubtleButton onClick={() => window.print()}>{tt("afdrukken")}</SubtleButton>
        </>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHeaderCell>{tt("stuk")}</TableHeaderCell>
            <TableHeaderCell>{tt("klasse")}</TableHeaderCell>
            <TableHeaderCell>{tt("bewarenTot")}</TableHeaderCell>
            {lijst.status === "uitgevoerd" && <TableHeaderCell>{tt("uitkomst")}</TableHeaderCell>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {lijst.regels.map((x) => (
            <TableRow key={x.object}>
              <TableCell>{x.titel ? <>{x.titel}<br /></> : null}<small><code>{x.object}</code> · {x.objecttype}</small></TableCell>
              <TableCell>{x.resultaat} · {x.klasse}</TableCell>
              <TableCell>{x.waardering === "blijvend-bewaren" ? "blijvend" : datum(x.archiefactiedatum)}</TableCell>
              {lijst.status === "uitgevoerd" && <TableCell>{x.uitkomst}{x.reden ? `: ${x.reden}` : ""}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
