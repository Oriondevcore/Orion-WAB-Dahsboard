import axios from "axios";
import { GoogleGenAI } from "@google/genai";

export type LLMProvider = "gemini" | "openrouter" | "openai" | "lmstudio" | "ollama";

interface LLMConfig {
  provider: LLMProvider;
  personality: string;
  apiKeys: {
    openai: string;
    openrouter: string;
    [key: string]: string;
  };
  localModels: {
    lmstudio: string;
    ollama: string;
  };
}

export async function getLLMResponse(prompt: string, config: LLMConfig): Promise<string> {
  const { provider, personality, apiKeys, localModels } = config;

  try {
    switch (provider) {
      case "gemini": {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        const response = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: prompt,
          config: {
            systemInstruction: personality
          }
        });
        return response.text || "No response from Gemini.";
      }

      case "openai": {
        const response = await axios.post(
          "https://api.openai.com/v1/chat/completions",
          {
            model: "gpt-4o-mini",
            messages: [
              { role: "system", content: personality },
              { role: "user", content: prompt }
            ]
          },
          {
            headers: {
              "Authorization": `Bearer ${apiKeys.openai}`,
              "Content-Type": "application/json"
            }
          }
        );
        return response.data.choices[0].message.content;
      }

      case "openrouter": {
        const response = await axios.post(
          "https://openrouter.ai/api/v1/chat/completions",
          {
            model: "meta-llama/llama-3.1-8b-instruct:free",
            messages: [
              { role: "system", content: personality },
              { role: "user", content: prompt }
            ]
          },
          {
            headers: {
              "Authorization": `Bearer ${apiKeys.openrouter}`,
              "Content-Type": "application/json",
              "HTTP-Referer": "https://ais-dev.run.app", // Required by OpenRouter
              "X-Title": "Orion WhatsApp Bot"
            }
          }
        );
        return response.data.choices[0].message.content;
      }

      case "lmstudio": {
        const response = await axios.post(
          `${localModels.lmstudio}/chat/completions`,
          {
            messages: [
              { role: "system", content: personality },
              { role: "user", content: prompt }
            ]
          }
        );
        return response.data.choices[0].message.content;
      }

      case "ollama": {
        const response = await axios.post(
          `${localModels.ollama}/generate`,
          {
            model: "llama3",
            prompt: `System: ${personality}\nUser: ${prompt}`,
            stream: false
          }
        );
        return response.data.response;
      }

      default:
        return "Unknown provider selected.";
    }
  } catch (error: any) {
    console.error(`LLM Error (${provider}):`, error);
    const errorMsg = error.response?.data?.error?.message || error.message || String(error);
    throw new Error(`${provider.toUpperCase()} Error: ${errorMsg}`);
  }
}
