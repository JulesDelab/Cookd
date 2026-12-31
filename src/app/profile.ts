export const displayNameLimit = 60;
export const minimumPasswordLength = 8;
export const maximumPasswordBytes = 72;
export const avatarSizeLimit = 2 * 1024 * 1024;
export const avatarTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export type AvatarType = (typeof avatarTypes)[number];
export const avatarInputPixelLimit = 30_000_000;

export const displayNameError =
  "Entrez un nom d’affichage de 1 à 60 caractères.";
export const displayNameTaken = "Ce nom d’affichage est déjà utilisé.";
export const avatarTypeError = "Choisissez une image JPEG, PNG ou WebP.";
export const avatarSizeError = "Choisissez une image de 2 Mo ou moins.";
export const avatarInputPixelError =
  "Choisissez une photo de 30 mégapixels ou moins.";
export const avatarReadError =
  "Impossible de lire cette photo. Choisissez une autre image.";
export const passwordError =
  "Choisissez un mot de passe d’au moins 8 caractères.";
export const passwordLengthError = "Choisissez un mot de passe plus court.";
export const accountDeletionConfirmation = "SUPPRIMER";
