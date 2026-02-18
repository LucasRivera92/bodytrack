import { GoogleGenerativeAI } from "@google/generative-ai";

type Sex = "male" | "female";

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

// Deurenberg (aprox) %BF desde BMI, edad, sexo (sex=1 hombre, 0 mujer)
// BF% = 1.2*BMI + 0.23*age - 10.8*sex - 5.4
function bfFromAnthro(heightCm: number, weightKg: number, age: number, sex: Sex) {
  const hM = heightCm / 100;
  const bmi = weightKg / (hM * hM);
  const s = sex === "male" ? 1 : 0;
  const bf = 1.2 * bmi + 0.23 * age - 10.8 * s - 5.4;
  return { bmi, bf };
}

// Extrae JSON aunque Gemini meta texto alrededor
function extractJson(text: string) {
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) {
    throw new Error("Gemini no devolvió JSON válido.");
  }
  const raw = text.slice(first, last + 1);
  return JSON.parse(raw);
}

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("Missing GEMINI_API_KEY in .env.local");

const genAI = new GoogleGenerativeAI(apiKey);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      frontImage,
      backImage,
      sideImage,
      weight,      // number | null
      height_cm,   // number
      age_years,   // number
      sex,         // "male" | "female"
      // opcional: previous_bf_mid (para que Gemini “se ancle” al historial)
      previous_bf_mid,
    } = body;

    if (!frontImage || !backImage || !sideImage) {
      return Response.json(
        { error: "Missing images. Need frontImage, backImage, sideImage." },
        { status: 400 }
      );
    }

    if (!height_cm || !age_years || !sex) {
      return Response.json(
        { error: "Missing height_cm / age_years / sex." },
        { status: 400 }
      );
    }

    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

    // Prompt más científico + coherencia + doble chequeo interno
    const prompt = `
You are estimating male/female body fat visually from 3 photos, but you MUST enforce anthropometric plausibility.

Inputs:
- height_cm: ${height_cm}
- weight_kg: ${weight ?? "unknown"}
- age_years: ${age_years}
- sex: ${sex}
- previous_bf_mid (optional): ${previous_bf_mid ?? "none"}

TASK:
1) Produce TWO independent visual estimates (A and B). Do NOT reference each other.
2) Each estimate must include a BF range (min/max) and 4 morphology scores (0-10).
3) Then produce a COMBINED_VISUAL estimate by averaging A and B (range + scores).
4) Then produce a FINAL estimate that blends COMBINED_VISUAL with anthropometric plausibility using height/weight/age/sex:
   - If weight is provided, compute BMI and check if BF range implies unrealistic physique for that BMI/age/sex.
   - Adjust BF range conservatively toward plausibility, but DO NOT overfit BMI.
5) Uncertainty:
   - Base uncertainty on (a) disagreement between views, (b) disagreement A vs B, (c) lighting/pose issues, (d) mismatch visual vs plausibility.
   - uncertainty_pct must be 3..15.

Rules:
- Output ONLY valid JSON. No markdown. No extra commentary.
- BF range must be realistic, typically width 2..6 points (e.g. 22-26).
- Use technical morphological cues (abdominal subcutaneous layer thickness, iliac crest fat, lumbar/erector visibility, scapular definition, deltoid separation, flank contour).
- Scores are 0..10 integers.

OUTPUT JSON EXACTLY:
{
  "visual_A": {
    "abdominal_definition": number,
    "delt_biceps_separation": number,
    "lumbar_definition": number,
    "flank_leanness": number,
    "body_fat_min": number,
    "body_fat_max": number,
    "notes": "short"
  },
  "visual_B": { "...same keys..." },
  "combined_visual": {
    "abdominal_definition": number,
    "delt_biceps_separation": number,
    "lumbar_definition": number,
    "flank_leanness": number,
    "body_fat_min": number,
    "body_fat_max": number
  },
  "final": {
    "abdominal_definition": number,
    "delt_biceps_separation": number,
    "lumbar_definition": number,
    "flank_leanness": number,
    "body_fat_min": number,
    "body_fat_max": number,
    "uncertainty_pct": number,
    "confidence": "low|medium|high",
    "lighting_issue": boolean,
    "notes": "short technical note"
  }
}
`;

    const resp = await model.generateContent([
      { text: prompt },
      { inlineData: { mimeType: "image/jpeg", data: frontImage } },
      { inlineData: { mimeType: "image/jpeg", data: backImage } },
      { inlineData: { mimeType: "image/jpeg", data: sideImage } },
    ]);

    const text = resp.response.text();
    const parsed = extractJson(text);

    // ----------------------------
    // Capa “C”: recalibración matemática (coherencia antropométrica)
    // ----------------------------
    let final = parsed?.final;

    // Si Gemini no lo trae por algún motivo
    if (!final) throw new Error("Gemini no devolvió 'final'.");

    if (typeof weight === "number" && weight > 0) {
      const { bmi, bf } = bfFromAnthro(Number(height_cm), Number(weight), Number(age_years), sex as Sex);

      // Tomamos el BF visual medio y lo mezclamos con BF antropométrico
      const vMin = Number(final.body_fat_min);
      const vMax = Number(final.body_fat_max);
      const vMid = (vMin + vMax) / 2;

      // Peso de mezcla: visual manda, pero antropometría ancla
      // Si hay gran discrepancia, sube el peso antropométrico un poco.
      const diff = Math.abs(vMid - bf);
      const wAnthro = clamp(0.25 + diff * 0.02, 0.25, 0.45); // 0.25..0.45
      const wVisual = 1 - wAnthro;

      const blendedMid = wVisual * vMid + wAnthro * bf;

      // Anchura del rango: preserva algo del visual, pero limita
      const width = clamp(vMax - vMin, 2, 6);
      let outMin = blendedMid - width / 2;
      let outMax = blendedMid + width / 2;

      // Clamp razonable por sexo/edad (puedes ajustar)
      if ((sex as Sex) === "male") {
        outMin = clamp(outMin, 6, 40);
        outMax = clamp(outMax, 8, 45);
      } else {
        outMin = clamp(outMin, 12, 50);
        outMax = clamp(outMax, 15, 55);
      }

      // Si antropometría y visual chocan mucho, sube incertidumbre
      let unc = Number(final.uncertainty_pct ?? 8);
      unc = clamp(unc + diff * 0.2, 3, 15);

      final = {
        ...final,
        body_fat_min: round1(outMin),
        body_fat_max: round1(outMax),
        uncertainty_pct: Math.round(unc),
        notes: `${final.notes ?? ""} | BMI=${round1(bmi)} | AnthroBF~${round1(bf)} | blend(wA=${round1(wAnthro)})`,
      };
    }

    return Response.json({ parsed: { ...parsed, final } });
  } catch (error: any) {
    console.error("Gemini error:", error);
    return Response.json(
      { error: error?.message ?? "Gemini failed" },
      { status: 500 }
    );
  }
}
