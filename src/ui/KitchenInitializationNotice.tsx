export function KitchenInitializationNotice({
  notice,
  onDismiss,
}: {
  notice: string;
  onDismiss: () => void;
}) {
  return (
    <div className="notice warning" role="alert">
      <strong>Votre cuisine a été remplacée.</strong> {notice}
      <button className="text-button" onClick={onDismiss}>
        Fermer cet avis
      </button>
    </div>
  );
}
