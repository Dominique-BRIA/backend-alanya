-- EFFACER À DISTANCE LES DONNÉES D'UN COMPTE (réunion du 30/12/2026, A8 et A9).
--
-- Une ligne = « cet appareil doit effacer ce qu'il garde de ce compte ».
-- L'appareil relève ses ordres au démarrage, avant une connexion et quand sa
-- session est fermée ; il confirme ensuite (`recu_le`). C'est ce qui couvre un
-- téléphone éteint, ou un compte gardé mais déconnecté : il n'a plus de jeton,
-- donc aucun refus du serveur ne pourrait l'atteindre.
--
-- Rejouable. N'ajoute qu'une table.

CREATE TABLE IF NOT EXISTS "effacement_appareil" (
  "user_id"     UUID         NOT NULL REFERENCES "users" ("alanyaID") ON DELETE CASCADE ON UPDATE CASCADE,
  "device_id"   VARCHAR(255) NOT NULL,
  "libelle"     VARCHAR(100),
  "demande_par" VARCHAR(120) NOT NULL,
  "demande_le"  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  "recu_le"     TIMESTAMPTZ,
  PRIMARY KEY ("user_id", "device_id")
);
CREATE INDEX IF NOT EXISTS "idx_effacement_en_attente" ON "effacement_appareil" ("device_id") WHERE "recu_le" IS NULL;
