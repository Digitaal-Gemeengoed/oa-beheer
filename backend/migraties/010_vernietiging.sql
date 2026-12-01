-- Bewaren en vernietigen (OA-ontwerp vernietigen): rechten voor de
-- vernietigingslijsten en de bewaarinstellingen per gemeente. De lijsten en
-- instellingen zelf staan in het platform; hier alleen wie wat mag.
SET search_path = beheer, public;

ALTER TABLE groepen DROP CONSTRAINT IF EXISTS groepen_rechten_check;
ALTER TABLE groepen ADD CONSTRAINT groepen_rechten_check
  CHECK (rechten <@ ARRAY['accounts.view', 'accounts.manage', 'groups.view', 'groups.manage', 'audit.view', 'settings.view', 'settings.manage', 'metadata.view', 'metadata.manage', 'anonimiseren.view', 'classificatie.view', 'classificatie.manage', 'bewaartermijn.afwijken', 'gemeenten.manage', 'medewerkers.view', 'medewerkers.manage', 'vernietiging.view', 'vernietiging.manage', 'vernietiging.approve', 'bewaren.manage']::text[]);
