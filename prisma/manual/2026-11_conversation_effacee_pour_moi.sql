-- SUPPRIMER UNE CONVERSATION POUR MOI SEUL (27/11/2026).
--
-- Signalé par le user : supprimer une conversation la supprimait des DEUX
-- côtés — la route effaçait messages, membres et conversation pour tout le
-- monde. Désormais elle ne fait que poser, sur MA ligne de participant, la date
-- à partir de laquelle je revois les messages : avant elle, plus rien pour moi ;
-- l'autre garde tout. La conversation revient dans ma liste au prochain message.
--
-- ⚠️ PAS `historique_depuis` : ce champ règle aussi les versions de clé d'un
-- groupe chiffré ; le réutiliser couperait l'accès aux nouveaux messages.
--
-- Rejouable (deployer.sh applique tous les fichiers de ce dossier).
ALTER TABLE "conv_participants"
    ADD COLUMN IF NOT EXISTS "efface_le" TIMESTAMPTZ;
