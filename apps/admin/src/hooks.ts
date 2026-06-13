import { useEffect, useState } from "react";
import { api } from "./api";

/** Fetch `path` (or nothing when null), re-running when `key` changes. */
export function useFetch<T>(path: string | null, key: string = path ?? ""): { data: T | null; error: string | null; loading: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (path === null) return;
    let alive = true;
    setLoading(true);
    setError(null);
    api<T>(path)
      .then((d) => { if (alive) { setData(d); setLoading(false); } })
      .catch((e: unknown) => { if (alive) { setError(e instanceof Error ? e.message : String(e)); setLoading(false); } });
    return () => { alive = false; };
  }, [path, key]);

  return { data, error, loading };
}
