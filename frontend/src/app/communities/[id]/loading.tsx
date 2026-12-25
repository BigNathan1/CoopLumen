export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <div className="skeleton" style={{ height: 24, width: '40%', marginBottom: 12 }} />
      <div className="skeleton" style={{ height: 16, width: '60%', marginBottom: 24 }} />
      <div className="skeleton" style={{ height: 120, width: '100%' }} />
    </div>
  );
}
