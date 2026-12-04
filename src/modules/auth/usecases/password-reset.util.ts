// Le jeton de réinitialisation est un JWT signé avec un secret propre à l'utilisateur :
// JWT_SECRET + hash actuel du mot de passe. Conséquences :
//  - aucun stockage / migration nécessaire ;
//  - le lien devient invalide dès que le mot de passe change (usage unique).
export const PASSWORD_RESET_PURPOSE = 'password-reset';
export const PASSWORD_RESET_TTL_MINUTES = 30;

export function passwordResetSecret(passwordHash: string): string {
  return `${process.env.JWT_SECRET ?? ''}.${passwordHash}`;
}
