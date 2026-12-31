const features = [
  [
    "Gardez vos recettes",
    "Ingrédients, étapes et notes réunis au même endroit, faciles à retrouver.",
  ],
  [
    "Cuisinez plus facilement",
    "Des étapes claires et des quantités qui s’ajustent au nombre de portions.",
  ],
  [
    "Suivez le temps",
    "Des minuteries pour les temps de cuisson et de repos de vos recettes.",
  ],
  [
    "Préparez l’épicerie",
    "Les ingrédients de vos recettes dans une liste à cocher au magasin.",
  ],
  [
    "Utilisez vos provisions",
    "Déduisez ce que vous avez déjà de la liste pour éviter de le racheter.",
  ],
] as const;

export function PublicHome() {
  return (
    <div className="public-home">
      <h1 tabIndex={-1}>Vos recettes, prêtes quand vous cuisinez.</h1>
      <p>
        Un carnet privé pour garder vos recettes, cuisiner et préparer
        l’épicerie.
      </p>
      {features.map(([title, description]) => (
        <section key={title} className="public-feature">
          <h2>{title}</h2>
          <p>{description}</p>
        </section>
      ))}
    </div>
  );
}
