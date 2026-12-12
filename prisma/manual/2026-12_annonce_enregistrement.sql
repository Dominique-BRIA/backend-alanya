-- L'ENREGISTREMENT D'UN APPEL EST ANNONCÉ (12/12/2026, demande du user).
--
-- Avant de commencer, l'application de l'agent demande l'annonce ; celle du
-- correspondant affiche la mention, joue le message vocal, puis confirme. Le
-- serveur range ici l'instant de cette confirmation. Sans elle, le dépôt de
-- l'enregistrement est refusé (ANNONCE_ABSENTE).
--
-- Rejouable : deployer.sh l'applique à chaque mise en service.

ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "enregistrement_annonce_le" TIMESTAMPTZ;
