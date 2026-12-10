import { seedFaq, type SeedFaqItem } from "@/mocks/seed";

// FAQ dự phòng khi trợ lý AI không trả lời được (UC-16 A4): khớp từ khóa ngay trong trình duyệt,
// không gọi mạng, nên vẫn chạy khi ai-service tắt hoặc quá tải.

/** Từ quá phổ biến, không giúp phân biệt câu hỏi. */
const STOPWORDS = new Set([
  "tôi",
  "mình",
  "bạn",
  "có",
  "không",
  "là",
  "được",
  "của",
  "và",
  "thì",
  "cho",
  "khi",
  "nào",
  "gì",
  "này",
  "với",
  "để",
  "các",
  "những",
  "một",
  "thế",
  "làm",
  "sao",
]);

function terms(text: string): Set<string> {
  const words = text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u);
  return new Set(words.filter((word) => word.length >= 2 && !STOPWORDS.has(word)));
}

/** Tối đa `limit` câu FAQ có nhiều từ trùng nhất với câu hỏi (câu hỏi FAQ nặng gấp đôi câu trả lời). */
export function matchFaq(question: string, limit = 3): SeedFaqItem[] {
  const wanted = terms(question);
  if (wanted.size === 0) return [];
  return seedFaq
    .map((item) => {
      const inQuestion = terms(item.question);
      const inAnswer = terms(item.answer);
      let score = 0;
      for (const word of wanted) {
        if (inQuestion.has(word)) score += 2;
        else if (inAnswer.has(word)) score += 1;
      }
      return { item, score };
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ item }) => item);
}
