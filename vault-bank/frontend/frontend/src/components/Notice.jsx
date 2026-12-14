export default function Notice({ msg }) {
  if (!msg) return null;
  return (
    <p className={`notice ${msg.kind}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
      {msg.text}
    </p>
  );
}
