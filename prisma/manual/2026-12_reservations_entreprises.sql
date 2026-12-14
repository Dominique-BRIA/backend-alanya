-- LA RÉSERVATION DE CONVERSATION DEVIENT RÉSERVÉE AUX ENTREPRISES (14/12/2026,
-- décision du user). Les réservations posées par des comptes qui ne sont
-- rattachés à aucune entreprise sont levées : elles retiraient à ces
-- particuliers l'écriture et les appels sur leurs autres appareils.
--
-- Rejouable : sans effet une fois les réservations levées.

DELETE FROM "conversation_lock" l
USING "users" u
WHERE u."alanyaID" = l."alanyaID"
  AND u."idcompany" IS NULL;
