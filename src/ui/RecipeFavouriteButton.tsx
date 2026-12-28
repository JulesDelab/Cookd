const favouriteIcon = new URL("../assets/icons/favorites.svg", import.meta.url)
  .href;
export const filledFavouriteIcon = new URL(
  "../assets/icons/favorites-filled.svg",
  import.meta.url,
).href;

export function RecipeFavouriteButton({
  favourite,
  onToggle,
  disabled,
  saving,
}: {
  favourite: boolean;
  onToggle: () => void;
  disabled?: boolean;
  saving?: boolean;
}) {
  const label = favourite ? "Retirer des favoris" : "Ajouter aux favoris";
  return (
    <button
      type="button"
      className="cookbook-favourite"
      aria-pressed={favourite}
      aria-label={label}
      title={label}
      aria-busy={saving}
      aria-disabled={saving || undefined}
      disabled={disabled}
      onClick={() => {
        if (!saving) onToggle();
      }}
    >
      <img src={favouriteIcon} alt="" width={24} height={24} />
      <img src={filledFavouriteIcon} alt="" width={24} height={24} />
    </button>
  );
}
