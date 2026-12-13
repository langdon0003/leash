// nexxo-fp: 1dc1ca57
"use client";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api-client";

/** GET `path` on mount and whenever reload() is called. Data is undefined while the first load runs; `at` is when it arrived. */
export function useApi<T>(path: string | null, opts: { redirectOn401?: boolean } = {}) {
  const [state, setState] = useState<{ data?: T; error?: ApiError; loading: boolean; at?: number }>({ loading: true });
  const [nonce, setNonce] = useState(0);
  const redirect = opts.redirectOn401;
  useEffect(() => {
    if (!path) return;
    let alive = true;
    api<T>(path, { redirectOn401: redirect })
      .then((data) => alive && setState({ data, loading: false, at: Date.now() }))
      .catch((error: ApiError) => alive && setState((s) => ({ data: s.data, error, loading: false })));
    return () => { alive = false; };
  }, [path, nonce, redirect]);
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    setNonce((n) => n + 1);
  }, []);
  return { ...state, reload };
}
