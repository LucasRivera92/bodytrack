"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "./lib/supabaseClient";
import Link from "next/link";

type FinalResult = {
  abdominal_definition: number;
  delt_biceps_separation: number;
  lumbar_definition: number;
  flank_leanness: number;
  body_fat_min: number;
  body_fat_max: number;
  uncertainty_pct: number;
  confidence: "low" | "medium" | "high";
  lighting_issue: boolean;
  notes: string;
};

type CheckinRow = {
  id: string;
  date: string;
  weight: number | null;

  // principales
  body_fat_min: number | null;
  body_fat_max: number | null;

  abdominal_definition: number | null;

  // extras
  delt_biceps_separation?: number | null;
  lumbar_definition?: number | null;
  flank_leanness?: number | null;

  confidence: string | null;
  uncertainty_pct: number | null;
  notes: string | null;
};

function todayISODate() {
  return new Date().toISOString().slice(0, 10);
}

async function fileToBase64NoPrefix(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(file);
  });
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex === -1) throw new Error("Base64 inválido");
  return dataUrl.slice(commaIndex + 1);
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

// Suavizado: EMA sobre BF_mid (promedio min/max)
function smoothBF(currentMin: number, currentMax: number, prevMid: number | null) {
  const curMid = (currentMin + currentMax) / 2;

  if (prevMid == null) {
    return { min: currentMin, max: currentMax, mid: curMid, applied: false };
  }

  // alpha más alto = sigue al modelo, pero evita saltos grandes
  const alpha = 0.65;
  const smMid = alpha * curMid + (1 - alpha) * prevMid;

  // Limita el salto máximo por día (puntos porcentuales BF)
  const maxJump = 1.5;
  const limitedMid = clamp(smMid, prevMid - maxJump, prevMid + maxJump);

  // Mantiene el ancho del rango, pero lo limita (2..6)
  const width = clamp(currentMax - currentMin, 2, 6);
  const outMin = limitedMid - width / 2;
  const outMax = limitedMid + width / 2;

  return { min: outMin, max: outMax, mid: limitedMid, applied: true };
}

export default function Home() {
  // Auth
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [uid, setUid] = useState<string | null>(null);

  // Inputs manuales mínimos
  const [weight, setWeight] = useState<string>("85");
  const [heightCm, setHeightCm] = useState<string>("180");
  const [ageYears, setAgeYears] = useState<string>("33");
  const [sex, setSex] = useState<"male" | "female">("male");

  // Files
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [sideFile, setSideFile] = useState<File | null>(null);

  const [frontPreview, setFrontPreview] = useState("");
  const [backPreview, setBackPreview] = useState("");
  const [sidePreview, setSidePreview] = useState("");

  // State
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const [final, setFinal] = useState<FinalResult | null>(null);
  const [history, setHistory] = useState<CheckinRow[]>([]);

  const canAnalyze = useMemo(() => {
    return !!uid && !!frontFile && !!backFile && !!sideFile && !loading;
  }, [uid, frontFile, backFile, sideFile, loading]);

  const refreshUser = async () => {
    const { data } = await supabase.auth.getUser();
    setUid(data.user?.id ?? null);
  };

  useEffect(() => {
    refreshUser();
    const { data: sub } = supabase.auth.onAuthStateChange(() => refreshUser());
    return () => sub.subscription.unsubscribe();
  }, []);

  const loadHistory = async () => {
    if (!uid) return;
    const { data, error } = await supabase
      .from("checkins")
      .select(
        "id,date,weight,body_fat_min,body_fat_max,abdominal_definition,delt_biceps_separation,lumbar_definition,flank_leanness,confidence,uncertainty_pct,notes"
      )
      .eq("user_id", uid)
      .order("date", { ascending: false })
      .limit(20);

    if (error) {
      setMsg("❌ Error cargando historial: " + error.message);
      return;
    }
    setHistory((data ?? []) as CheckinRow[]);
  };

  useEffect(() => {
    if (uid) loadHistory();
  }, [uid]);

  const handleSignUp = async () => {
    setMsg("Registrando...");
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) setMsg("❌ " + error.message);
    else setMsg("✅ Registro listo. Revisa tu email y confirma si te lo pide.");
  };

  const handleLogin = async () => {
    try {
      setMsg("Iniciando sesión...");

      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setMsg("❌ " + error.message);
        return;
      }

      const { data: userData } = await supabase.auth.getUser();

      if (userData.user) {
        setUid(userData.user.id);
        setMsg("✅ Sesión iniciada correctamente.");
      } else {
        setMsg("⚠️ Login OK pero usuario no detectado.");
      }
    } catch (err: any) {
      setMsg("❌ Error inesperado: " + err?.message);
    }
  };


  const handleLogout = async () => {
    await supabase.auth.signOut();
    setFinal(null);
    setHistory([]);
    setMsg("👋 Sesión cerrada.");
  };

  const setPreview = (file: File, setter: (v: string) => void) => {
    const url = URL.createObjectURL(file);
    setter(url);
  };

  const pickFront = (f: File | null) => {
    setFrontFile(f);
    if (f) setPreview(f, setFrontPreview);
    else setFrontPreview("");
  };
  const pickBack = (f: File | null) => {
    setBackFile(f);
    if (f) setPreview(f, setBackPreview);
    else setBackPreview("");
  };
  const pickSide = (f: File | null) => {
    setSideFile(f);
    if (f) setPreview(f, setSidePreview);
    else setSidePreview("");
  };

  const getPrevBfMid = () => {
    // historial ordenado DESC: el 0 es el más reciente
    const last = history?.[0];
    if (!last || last.body_fat_min == null || last.body_fat_max == null) return null;
    return (last.body_fat_min + last.body_fat_max) / 2;
  };

  const handleAnalyzeAndSave = async () => {
    try {
      if (!uid) return setMsg("❌ No hay sesión activa.");
      if (!frontFile || !backFile || !sideFile) return setMsg("❌ Falta 1 imagen (deben ser 3).");

      const h = Number(heightCm);
      const a = Number(ageYears);
      const w = weight ? Number(weight) : null;

      if (!h || !a) return setMsg("❌ Falta altura/edad.");
      if (w != null && (Number.isNaN(w) || w <= 0)) return setMsg("❌ Peso inválido.");

      setLoading(true);
      setMsg("🔎 Analizando 3 imágenes con Gemini (híbrido + coherencia)...");

      const frontImage = await fileToBase64NoPrefix(frontFile);
      const backImage = await fileToBase64NoPrefix(backFile);
      const sideImage = await fileToBase64NoPrefix(sideFile);

      const prevBfMid = getPrevBfMid();

      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frontImage,
          backImage,
          sideImage,
          weight: w,
          height_cm: h,
          age_years: a,
          sex,
          previous_bf_mid: prevBfMid,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "Error analyzing images (Gemini).");
      }

      const json = await res.json();
      const rawFinal: FinalResult | null = json?.parsed?.final ?? null;

      if (!rawFinal) throw new Error("Gemini no devolvió 'final'.");

      // Suavizado matemático para estabilidad
      const sm = smoothBF(rawFinal.body_fat_min, rawFinal.body_fat_max, prevBfMid);

      const finalToSave: FinalResult = {
        ...rawFinal,
        body_fat_min: Math.round(sm.min * 10) / 10,
        body_fat_max: Math.round(sm.max * 10) / 10,
        notes: `${rawFinal.notes}${sm.applied ? " | smooth=EMA+clamp" : ""}`,
      };

      setFinal(finalToSave);

      setMsg("💾 Guardando (1 registro por día)...");

      const date = todayISODate();

      const payload = {
        user_id: uid,
        date,
        weight: w,

        abdominal_definition: finalToSave.abdominal_definition,
        delt_biceps_separation: finalToSave.delt_biceps_separation,
        lumbar_definition: finalToSave.lumbar_definition,
        flank_leanness: finalToSave.flank_leanness,

        body_fat_min: finalToSave.body_fat_min,
        body_fat_max: finalToSave.body_fat_max,

        uncertainty_pct: finalToSave.uncertainty_pct,
        confidence: finalToSave.confidence,
        lighting_issue: finalToSave.lighting_issue,
        notes: finalToSave.notes,
      };

      const { error } = await supabase
        .from("checkins")
        .upsert(payload, { onConflict: "user_id,date" });

      if (error) throw new Error(error.message);

      setMsg("✅ Guardado OK. Abajo ves el historial (y también en Supabase).");
      await loadHistory();
    } catch (e: any) {
      setMsg("❌ " + (e?.message || "Error desconocido"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="p-6 max-w-xl mx-auto flex flex-col gap-5">
      <h1 className="text-2xl font-bold">BodyTrack</h1>
      {uid && (
        <Link
          className="border rounded px-3 py-2 w-fit text-sm"
          href="/dashboard"
        >    
          Ver Dashboard 📊
        </Link>
      )}


      {!uid ? (
        <section className="border rounded p-4 flex flex-col gap-3">
          <div className="font-semibold">1) Login / Registro</div>

          <input
            className="border p-2 rounded"
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />

          <input
            className="border p-2 rounded"
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />

          <div className="flex gap-2">
            <button className="border rounded px-3 py-2" onClick={handleSignUp}>
              Registrarse
            </button>
            <button className="border rounded px-3 py-2" onClick={handleLogin}>
              Iniciar sesión
            </button>
          </div>

          <div className="text-sm text-zinc-600">
            Si te dice “email no confirmado”, abre tu correo y confirma el link.
          </div>
        </section>
      ) : (
        <section className="border rounded p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="font-semibold">✅ Sesión activa</div>
            <button className="border rounded px-3 py-2" onClick={handleLogout}>
              Salir
            </button>
          </div>
          <div className="text-sm break-all text-zinc-600">UID: {uid}</div>
        </section>
      )}

      <section className="border rounded p-4 flex flex-col gap-3">
        <div className="font-semibold">2) Nuevo check-in (3 fotos + datos mínimos)</div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm">Peso (kg)</label>
            <input
              className="border p-2 rounded w-full"
              type="number"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
          </div>
          <div>
            <label className="text-sm">Altura (cm)</label>
            <input
              className="border p-2 rounded w-full"
              type="number"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
            />
          </div>
          <div>
            <label className="text-sm">Edad (años)</label>
            <input
              className="border p-2 rounded w-full"
              type="number"
              value={ageYears}
              onChange={(e) => setAgeYears(e.target.value)}
            />
          </div>
          <div>
            <label className="text-sm">Sexo</label>
            <select
              className="border p-2 rounded w-full"
              value={sex}
              onChange={(e) => setSex(e.target.value as "male" | "female")}
            >
              <option value="male">Hombre</option>
              <option value="female">Mujer</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium">Frontal</div>
            <input type="file" accept="image/*" onChange={(e) => pickFront(e.target.files?.[0] ?? null)} />
            {frontPreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={frontPreview} alt="front" className="rounded border" />
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium">Espalda</div>
            <input type="file" accept="image/*" onChange={(e) => pickBack(e.target.files?.[0] ?? null)} />
            {backPreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={backPreview} alt="back" className="rounded border" />
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium">Lateral</div>
            <input type="file" accept="image/*" onChange={(e) => pickSide(e.target.files?.[0] ?? null)} />
            {sidePreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={sidePreview} alt="side" className="rounded border" />
            )}
          </div>
        </div>

        <button
          className="border rounded px-3 py-2 disabled:opacity-50"
          disabled={!canAnalyze}
          onClick={handleAnalyzeAndSave}
        >
          {loading ? "Analizando..." : "Analizar (híbrido) y guardar (hoy)"}
        </button>

        <div className="text-sm text-zinc-600">
          BF = % grasa corporal. Ej: “23–28” = entre 23% y 28%.
        </div>
      </section>

      {final && (
        <section className="border rounded p-4 flex flex-col gap-2">
          <div className="font-semibold">Resultado (combined + coherencia + suavizado)</div>
          <div>BF: {final.body_fat_min}–{final.body_fat_max}%</div>
          <div>Abdominal: {final.abdominal_definition}/10</div>
          <div>Deltoide/Bíceps: {final.delt_biceps_separation}/10</div>
          <div>Lumbar: {final.lumbar_definition}/10</div>
          <div>Flancos: {final.flank_leanness}/10</div>
          <div>Incertidumbre: {final.uncertainty_pct}%</div>
          <div>Confianza: {final.confidence}</div>
          <div>Problema de luz: {final.lighting_issue ? "sí" : "no"}</div>
          <div className="text-sm text-zinc-600">Notas: {final.notes}</div>
        </section>
      )}

      <section className="border rounded p-4 flex flex-col gap-3">
        <div className="font-semibold">3) Historial (últimos 20)</div>

        {history.length === 0 ? (
          <div className="text-sm text-zinc-600">Aún no hay check-ins.</div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="text-sm">✅ Encontré {history.length} check-ins.</div>
            {history.map((c) => (
              <div key={c.id} className="border rounded p-3">
                <div>
                  <b>Fecha:</b> {c.date}
                </div>
                <div>
                  <b>Peso:</b> {c.weight ?? "—"}
                </div>
                <div>
                  <b>BF:</b> {c.body_fat_min ?? "—"}–{c.body_fat_max ?? "—"}%
                </div>
                <div>
                  <b>Abdominal:</b> {c.abdominal_definition ?? "—"}/10
                </div>
                <div className="text-xs text-zinc-600">
                  Confianza: {c.confidence ?? "—"} | Incertidumbre: {c.uncertainty_pct ?? "—"}%
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <p className="text-sm">{msg}</p>
    </main>
  );
}
