import { HealthMetrics, Nudge } from '../types';

// --- CONFIGURATION ---
const getEnv = (key: string, fallback: string): string => {
  try {
    // @ts-ignore
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      // @ts-ignore
      return import.meta.env[key] || fallback;
    }
  } catch (e) {}
  return fallback;
};

const apiKey = getEnv("VITE_OPENROUTER_API_KEY", "");
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

// ✅ FIXED MODEL ID: Use the stable Flash 2.0 endpoint
// Alternative if this fails: "google/gemini-flash-1.5"
const MODEL_ID = "google/gemini-2.0-flash-001"; 

const isDemoMode = () => !apiKey || apiKey === "demo";

// --- HELPER: RETRY LOGIC (Exponential Backoff) ---
const callWithRetry = async (fn: () => Promise<any>, retries = 3, delay = 2000): Promise<any> => {
  try {
    return await fn();
  } catch (error: any) {
    const isRateLimit = error?.status === 429 || error?.code === 429 || error?.message?.includes('429');
    const isServerOverload = error?.status === 503 || error?.code === 503;

    if ((isRateLimit || isServerOverload) && retries > 0) {
      console.warn(`⚠️ API Limit hit. Retrying in ${delay / 1000}s... (Attempts left: ${retries})`);
      await new Promise(resolve => setTimeout(resolve, delay));
      return callWithRetry(fn, retries - 1, delay * 2);
    }
    throw error;
  }
};

// --- HELPER: GENERIC OPENROUTER CALL ---
const fetchOpenRouter = async (messages: any[], jsonMode = true) => {
  if (isDemoMode()) throw new Error("Demo Mode Active");

  console.log(`🔌 Connecting to OpenRouter (${MODEL_ID})...`);

  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:5173", 
      "X-Title": "HealthIQure",
    },
    body: JSON.stringify({
      model: MODEL_ID,
      messages: messages,
      // OpenRouter uses 'response_format' for JSON mode
      response_format: jsonMode ? { type: "json_object" } : undefined 
    })
  });

  if (!response.ok) {
    const errorBody = await response.text();
    // Log the full error to help debugging
    console.error("OpenRouter Error Details:", errorBody);
    throw { status: response.status, message: errorBody };
  }

  const data = await response.json();
  return data.choices[0].message.content;
};

// --- API FUNCTIONS ---

export const extractClinicalData = async (base64Image: string): Promise<any> => {
  if (isDemoMode()) {
    console.log("Demo Mode: Returning mock clinical data");
    await new Promise(r => setTimeout(r, 1500));
    return { hba1c: 5.4, cholesterol: 178, hemoglobin: 14.2, fastingSugar: 88, isMock: true };
  }

  try {
    // 1. Ensure Base64 format is correct
    // If the string doesn't start with "data:", assume it's a raw base64 jpeg
    const imageUrl = base64Image.startsWith('data:') 
      ? base64Image 
      : `data:image/jpeg;base64,${base64Image}`;

    const resultText = await callWithRetry(async () => {
      return await fetchOpenRouter([
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Analyze this medical lab report. Extract: HbA1c, Cholesterol (Total), Hemoglobin, and Fasting Sugar. Return ONLY valid JSON with keys: hba1c, cholesterol, hemoglobin, fastingSugar. Values must be numbers. Use null if not found."
            },
            {
              type: "image_url",
              image_url: {
                url: imageUrl
              }
            }
          ]
        },
      ]);
    });

    const parsed = JSON.parse(resultText || "{}");
    if (Object.keys(parsed).length === 0) throw new Error("Empty response");
    return parsed;

  } catch (error) {
    console.warn("OpenRouter Vision Failed (Mock Fallback):", error);
    return { hba1c: 5.7, cholesterol: 185, hemoglobin: 13.8, fastingSugar: 95, isMock: true };
  }
};

export const getAIHealthNudges = async (metrics: HealthMetrics): Promise<Nudge[]> => {
  if (isDemoMode()) {
    console.log("Demo Mode: Returning mock nudges");
    return [
      { title: "Walk & Talk", description: "Take your next meeting walking. You need 2k more steps.", icon: "shoe" },
      { title: "Hydration Check", description: "Replace one soda with water today to help blood sugar.", icon: "water" },
      { title: "Sleep Routine", description: "Try to sleep 30 mins earlier to lower blood pressure.", icon: "bed" }
    ];
  }

  try {
    const prompt = `
      User Health Metrics:
      Age: ${metrics.age}
      BMI: ${(metrics.weight / ((metrics.height/100)**2)).toFixed(1)}
      Steps: ${metrics.dailySteps}
      Smoker: ${metrics.smoker}
      
      Generate 3 specific, short, behavioral nudges.
      Return strictly a JSON object with a key "nudges" containing an array. 
      Each item must have: title, description, icon (use strictly one of: 'shoe', 'apple', 'water', 'sun', 'bed').
    `;

    const resultText = await callWithRetry(async () => {
      return await fetchOpenRouter([
        { role: "system", content: "You are a health assistant. You only respond in JSON." },
        { role: "user", content: prompt }
      ]);
    });

    const parsed = JSON.parse(resultText || "{}");
    // Handle case where AI returns array directly or wrapped in object
    return Array.isArray(parsed) ? parsed : (parsed.nudges || []);

  } catch (error) {
    console.warn("OpenRouter Logic Failed (Mock Fallback):", error);
    return [
      { title: "Active Commute", description: "Park further away to increase daily steps.", icon: "shoe" },
      { title: "Fiber Boost", description: "Add a serving of vegetables to dinner.", icon: "apple" },
      { title: "Morning Sun", description: "Get 10 mins of sunlight for Vitamin D.", icon: "sun" }
    ];
  }
};
