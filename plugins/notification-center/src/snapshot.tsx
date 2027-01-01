function Fields({ value }: { value: unknown }) {
  if (Array.isArray(value))
    return (
      <ol>
        {value.map((v, i) => (
          <li key={i}>
            <Fields value={v} />
          </li>
        ))}
      </ol>
    );
  if (value && typeof value === "object")
    return (
      <dl>
        {Object.entries(value).map(([key, v]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>
              <Fields value={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return <>{String(value ?? "—")}</>;
}
export function Snapshot({ context, title }: { context: unknown; title: string }) {
  return (
    <details className="nc-snapshot">
      <summary>{title}</summary>
      <Fields value={context} />
    </details>
  );
}
