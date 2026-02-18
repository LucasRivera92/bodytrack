"use client";

import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import Link from "next/link";

type Checkin = {
  id: string;
  date: string;
  weight: number | null;
  body_fat_min: number | null;
  body_fat_max: number | null;
};

export default function Dashboard() {
  const [uid, setUid] = useState<string | null>(null);
  const [data, setData] = useState<Checkin[]>([]);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const load = async () => {
      const { data: userData } = await supabase.auth.getUser();
      const userId = userData.user?.id ?? null;
      setUid(userId);

      if (!userId) return;

      const { data, error } = await supabase
        .from("checkins")
        .select("id,date,weight,body_fat_min,body_fat_max")
        .eq("user_id", userId)
        .order("date", { ascending: true });

      if (error) {
        setMsg("Error cargando datos");
        return;
      }

      setData(data ?? []);
    };

    load();
  }, []);

  const getMid = (c: Checkin) => {
    if (c.body_fat_min == null || c.body_fat_max == null) return null;
    return ((c.body_fat_min + c.body_fat_max) / 2).toFixed(1);
  };

  return (
    <main className="p-6 max-w-xl mx-auto flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Dashboard 📊</h1>

      <Link className="border rounded px-3 py-2 w-fit text-sm" href="/">
        ← Volver
      </Link>

      {!uid && <div>No hay sesión activa.</div>}

      {data.length === 0 ? (
        <div>No hay datos aún.</div>
      ) : (
        <div className="flex flex-col gap-3">
          {data.map((c) => (
            <div key={c.id} className="border rounded p-3">
              <div><b>Fecha:</b> {c.date}</div>
              <div><b>Peso:</b> {c.weight ?? "—"} kg</div>
              <div><b>BF suavizado:</b> {getMid(c) ?? "—"}%</div>
            </div>
          ))}
        </div>
      )}

      {msg && <div>{msg}</div>}
    </main>
  );
}
