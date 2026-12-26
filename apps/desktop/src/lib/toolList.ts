import type { ToolId } from "../api/contract";
import type { IconName } from "../components/Icon";

export interface ToolInfo {
  id: string; name: string; what: string; icon: IconName; group: "Understand" | "Exams and memory" | "Work it out";
  /** Set for tools the offline AI answers. */
  ai?: { tool: ToolId; label: string; placeholder: string; button: string; example: string; rows: number };
}
export const TOOLS: ToolInfo[] = [
  { id: "explain", name: "Explain simply", what: "Any topic in child-easy words, with an everyday comparison", icon: "spark", group: "Understand",
    ai: { tool: "explain", label: "What should I explain?", placeholder: "Recursion", button: "Explain it", example: "How does an LLM predict the next word?", rows: 2 } },
  { id: "summary", name: "Summarise", what: "Turn a long passage into main points and key words", icon: "notes", group: "Understand",
    ai: { tool: "summary", label: "Paste the text", placeholder: "Paste a passage, or type a topic", button: "Summarise", example: "A process is a program in execution. It has its own memory, a program counter and open files. A thread is a smaller unit inside a process. Threads of one process share memory, so switching between them is cheaper, but one bad thread can corrupt data for all of them.", rows: 7 } },
  { id: "compare", name: "Compare", what: "Two ideas side by side in a table, and when to use each", icon: "compare", group: "Understand",
    ai: { tool: "compare", label: "What should I compare?", placeholder: "Stack and queue", button: "Compare", example: "TCP and UDP", rows: 2 } },
  { id: "translate", name: "Hindi and English", what: "Simple translation that keeps technical words", icon: "translate", group: "Understand",
    ai: { tool: "translate", label: "Text to translate", placeholder: "Paste English, Hindi or Hinglish text", button: "Translate", example: "Binary search works only on a sorted list. Each step throws away half of the list.", rows: 5 } },
  { id: "exam", name: "Exam answer", what: "A model answer for the marks you choose", icon: "exam", group: "Exams and memory",
    ai: { tool: "exam", label: "Exam question", placeholder: "Define normalization and explain 1NF, 2NF and 3NF", button: "Write the answer", example: "Explain deadlock and its four necessary conditions.", rows: 3 } },
  { id: "memory", name: "Memory tricks", what: "Mnemonics, pictures and quick recall questions", icon: "bulb", group: "Exams and memory",
    ai: { tool: "memory", label: "What do you want to remember?", placeholder: "The seven OSI layers in order", button: "Make it stick", example: "The seven OSI layers in order", rows: 3 } },
  { id: "teachback", name: "Teach it back", what: "Explain a topic yourself and see what is missing", icon: "chat", group: "Exams and memory",
    ai: { tool: "teachback", label: "Explain a topic in your own words", placeholder: "A stack is…", button: "Check my explanation", example: "A stack is a list where you add at the top. When you remove something you always get the oldest item first.", rows: 6 } },
  { id: "cards", name: "Flashcard maker", what: "Cards from your text. You choose which to keep", icon: "cards", group: "Exams and memory" },
  { id: "solve", name: "Step-by-step solver", what: "Given, find, steps, answer and a check", icon: "steps", group: "Work it out",
    ai: { tool: "solve", label: "The problem", placeholder: "A train covers 180 km in 2.5 hours. Find its average speed.", button: "Solve it", example: "Solve 2x² - 5x - 3 = 0", rows: 4 } },
  { id: "calculator", name: "Calculator", what: "Scientific calculator with history", icon: "calculator", group: "Work it out" },
  { id: "graph", name: "Graph plotter", what: "Draw up to three functions and read their values", icon: "graph", group: "Work it out" },
  { id: "focus", name: "Focus timer", what: "Timed study sessions with breaks, shown in the menu", icon: "timer", group: "Work it out" },
];
