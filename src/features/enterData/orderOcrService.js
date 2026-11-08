// ============================================
// ORDER OCR SERVICE — Groq Vision API (bepul) orqali
// mebel sexi qo'lyozma buyurtmadan ma'lumot ajratish
// Model: qwen/qwen3.8-27b (vision qo'llab-quvvatlaydi)
// ============================================
// Kerakli .env o'zgaruvchisi:
// VITE_GROQ_API_KEY=...
// Kalit: https://console.groq.com/keys

const GROQ_MODEL = 'qwen/qwen3.8-27b'
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions'

const SYSTEM_PROMPT = `Siz mebel sexi daftarlaridagi qo'lyozma buyurtmalarni o'qiydigan mutaxassisiz. Rasmdagi yozuvlar har xil qo'lyozmada, qiyshiq yoki qisqartma bo'lishi mumkin.

Quyidagi qisqartmalarni to'g'ri va aniq tushunib, mos keladigan kalitlarga ajrating:
- "t", "tesh", "sverleniye", "teshik" -> piercing (teshik ochish)
- "prischatka", "kormka", "kr", "kromka", "primka" -> kromka
- "r", "rover", "frez", "frezerovka" -> rover
- "b", "bazis", "kesim", "kasa", "raskroy" -> bazis (kesish)
- "master", "usta", "masterfee" -> masterfee

Rasmdan ma'lumotlarni o'qib, FAQAT quyidagi JSON formatida javob qaytar:
{
  "client_name": "Mijoz ismi (agar yozilgan bo'lsa)",
  "phone_number": "Telefon (agar bo'lsa)",
  "materials": [
    {
      "material_name": "Material nomi",
      "count": 1,
      "price": 0,
      "format_name": "Format turi"
    }
  ],
  "services": {
    "bazis": 0,
    "cutting": 0,
    "kromka": 0,
    "piercing": 0,
    "rover": 0,
    "masterfee": 0,
    "sparas": 0,
    "anotherexpenses": 0
  },
  "opening_paid": 0
}

Qoida:
- Agar maydon topilmasa, 0 yoki bo'sh satr qaytaring.
- "sparas" zapchast/xarajatlar summasi, "masterfee" usta haqi, "anotherexpenses" boshqa xarajatlar.
- "opening_paid" — mijozdan oldindan olingan pul (avans).
- Boshqa matn yozmang, faqat JSON qaytar.`

const fileToBase64 = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.readAsDataURL(file)
    reader.onload = () => {
      const base64 = reader.result.split(',')[1]
      resolve(base64)
    }
    reader.onerror = reject
  })
}

// Rasmni token tejash uchun oldindan kichraytiradi (maks. 1024px, JPEG)
const MAX_IMAGE_DIMENSION = 1024

const resizeImageForOcr = (file) => {
  return new Promise((resolve) => {
    const img = new Image()
    const objectUrl = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height))
      if (scale === 1) {
        resolve(file)
        return
      }
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(
        (blob) => resolve(blob || file),
        'image/jpeg',
        0.8,
      )
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(file)
    }
    img.src = objectUrl
  })
}

const extractJson = (text) => {
  const jsonText = String(text || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim()
  return JSON.parse(jsonText)
}

export const getOcrApiKey = () => import.meta.env.VITE_GROQ_API_KEY || null

export const hasOcrApiKey = () => Boolean(getOcrApiKey())

// Groq Vision API orqali rasmdan buyurtma ma'lumotlarini ajratadi
// (Groq OpenAI bilan mos API formatini ishlatadi)
export const extractOrderFromImage = async (file, apiKey = getOcrApiKey()) => {
  if (!apiKey) {
    throw new Error('AI Vision API kaliti sozlanmagan. VITE_GROQ_API_KEY ni .env ga kiriting.')
  }

  const processedFile = await resizeImageForOcr(file)
  const base64 = await fileToBase64(processedFile)

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        {
          role: 'system',
          content: SYSTEM_PROMPT,
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Quyidagi rasmda mebel sexi buyurtma daftari yozuvi bor. Undagi ma’lumotlarni o‘qing va ko‘rsatilgan JSON formatida qaytaring.',
            },
            {
              type: 'image_url',
              image_url: { url: `data:${processedFile.type || file.type};base64,${base64}` },
            },
          ],
        },
      ],
      max_tokens: 800,
      temperature: 0,
      response_format: { type: 'json_object' },
    }),
  })

  if (!response.ok) {
    let message = response.statusText
    try {
      const errData = await response.json()
      message = errData?.error?.message || message
    } catch {
      // statusText ishlatiladi
    }
    throw new Error(`Groq Vision API xatosi: ${message}`)
  }

  const data = await response.json()
  const text = data.choices?.[0]?.message?.content || '{}'
  return extractJson(text)
}

// UI da provider badge uchun
export const detectProvider = () => (hasOcrApiKey() ? 'groq' : null)
