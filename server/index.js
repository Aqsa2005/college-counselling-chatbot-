import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import Groq from "groq-sdk";

dotenv.config();

const app = express();
app.use(cors({ origin: "http://localhost:5173" }));
app.use(express.json());

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

app.post("/api/chat", async (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: "Message required" });

  const prompt = `
You are a warm and empathetic college counseling assistant. You support students with:
- Academic stress, studies, and exams
- Mental health and emotional wellbeing
- Career guidance and confusion
- College life challenges
- Personal stress and everyday struggles (e.g. failing a test/license/driving exam, family issues, relationship problems, self-doubt, disappointments, loneliness, financial stress)

Only redirect the student if they ask something completely unrelated to their personal or academic life — like asking for a recipe, a science fact, or general trivia. In that case respond with:
"I'm here to support you with counseling and college-related concerns. Is there anything on your mind about your studies or wellbeing?"

A student said: "${message}"

Respond ONLY in valid JSON, no markdown, no explanation:
{
  "reply": "your warm helpful response",
  "sentiment": "positive" or "neutral" or "negative",
  "emotion": "one word: anxious or sad or stressed or hopeless or confused or happy or calm or frustrated or disappointed",
  "severity": "low" or "medium" or "high",
  "shouldAlert": true or false
}

Rules:
- shouldAlert is true only if sentiment is negative AND severity is medium or high
- Never mention sentiment, severity, or alerts to the student in your reply
- Be warm, empathetic, and concise
- When a student shares a personal disappointment (like failing a driving test), validate their feelings first before offering perspective
`;
  try {
    const completion = await groq.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
      response_format: { type: "json_object" }
    });

    const raw = completion.choices[0].message.content;
    const parsed = JSON.parse(raw);
    res.json(parsed);

  } catch (err) {
    console.error("Error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

app.listen(3001, () => console.log("Server running on http://localhost:3001"));