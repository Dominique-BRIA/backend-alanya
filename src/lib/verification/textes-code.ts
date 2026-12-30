/**
 * Le message qui porte un code, dans les neuf langues de l'application.
 *
 * « La personne reçoit seulement le code » (réunion du 30/12/2026) : le code
 * d'abord, pour qui, combien de temps, et rien d'autre. `apercu` est ce que
 * montrent la liste et la notification : JAMAIS le code.
 */
type TextesCode = { apercu: string; message: (code: string, pour: string, minutes: number) => string };

const TEXTES: Record<string, TextesCode> = {
  fr: {
    apercu: "Code de vérification",
    message: (c, p, m) => `${c}\n\nVotre code de vérification pour ${p}. Il expire dans ${m} minutes. Ne le donnez à personne.`,
  },
  en: {
    apercu: "Verification code",
    message: (c, p, m) => `${c}\n\nYour verification code for ${p}. It expires in ${m} minutes. Do not share it with anyone.`,
  },
  es: {
    apercu: "Código de verificación",
    message: (c, p, m) => `${c}\n\nSu código de verificación para ${p}. Caduca en ${m} minutos. No lo comparta con nadie.`,
  },
  de: {
    apercu: "Bestätigungscode",
    message: (c, p, m) => `${c}\n\nIhr Bestätigungscode für ${p}. Er läuft in ${m} Minuten ab. Geben Sie ihn an niemanden weiter.`,
  },
  pt: {
    apercu: "Código de verificação",
    message: (c, p, m) => `${c}\n\nO seu código de verificação para ${p}. Expira em ${m} minutos. Não o partilhe com ninguém.`,
  },
  ru: {
    apercu: "Код подтверждения",
    message: (c, p, m) => `${c}\n\nВаш код подтверждения для ${p}. Срок действия: ${m} мин. Никому его не сообщайте.`,
  },
  zh: {
    apercu: "验证码",
    message: (c, p, m) => `${c}\n\n这是您用于「${p}」的验证码，${m} 分钟内有效。请勿告诉任何人。`,
  },
  sv: {
    apercu: "Verifieringskod",
    message: (c, p, m) => `${c}\n\nDin verifieringskod för ${p}. Den går ut om ${m} minuter. Dela den inte med någon.`,
  },
  no: {
    apercu: "Bekreftelseskode",
    message: (c, p, m) => `${c}\n\nBekreftelseskoden din for ${p}. Den utløper om ${m} minutter. Ikke del den med noen.`,
  },
};

/** Les textes de cette langue ; accepte aussi un `Accept-Language`. Repli : français. */
export function textesDuCode(langue: string | null | undefined): TextesCode {
  return TEXTES[(langue ?? "").trim().toLowerCase().split(/[-_,;]/)[0]] ?? TEXTES.fr;
}
