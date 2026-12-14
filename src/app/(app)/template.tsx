/** Re-mounted on every move between screens, so each one arrives the same way. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="arrive">{children}</div>;
}
