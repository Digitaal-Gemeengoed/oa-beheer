-- Woo-verzoeken (OA-ontwerp woo): rechten om de verzoeken en hun termijnen
-- te bewaken (woo.view) en om werkgroepen en de Woo-instellingen te beheren
-- (woo.manage). De verzoeken, taken en werkgroepen zelf staan in het platform.
SET search_path = beheer, public;

ALTER TABLE groepen DROP CONSTRAINT IF EXISTS groepen_rechten_check;
ALTER TABLE groepen ADD CONSTRAINT groepen_rechten_check
  CHECK (rechten <@ ARRAY['accounts.view', 'accounts.manage', 'groups.view', 'groups.manage', 'audit.view', 'settings.view', 'settings.manage', 'metadata.view', 'metadata.manage', 'anonimiseren.view', 'classificatie.view', 'classificatie.manage', 'bewaartermijn.afwijken', 'gemeenten.manage', 'medewerkers.view', 'medewerkers.manage', 'vernietiging.view', 'vernietiging.manage', 'vernietiging.approve', 'bewaren.manage', 'woo.view', 'woo.manage']::text[]);
