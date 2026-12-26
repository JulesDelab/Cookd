export class ConflictError extends Error {
  constructor(message?: string) {
    super(
      message ??
        "Votre cuisine a été modifiée dans une autre fenêtre. Votre dernière modification n’a pas été enregistrée. Exportez votre travail en cours, puis rechargez pour récupérer les données les plus récentes.",
    );
  }
}
