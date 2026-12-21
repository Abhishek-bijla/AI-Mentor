/** Local, templated lines for the tutor character. Picked deterministically by a seed (attempt id). */
import type { CharacterPersonality, TutorLanguage } from "../api/contract";

export type LineEvent = "greeting" | "correct" | "incorrect" | "levelup";

export const CHARACTER_LINES: Record<CharacterPersonality, Record<LineEvent, string[]>> = {
  calm_friend: {
    greeting: ["Hi, I'm {name}. Let's take it one small step at a time.", "Welcome back! No rush — we'll learn at your pace.", "Hello again. Pick anything you like, I'm right here."],
    correct: ["Nicely done. You really understood that.", "That's right! Take a breath and enjoy it.", "Well done — slow and steady works.", "Correct. You're getting more confident, I can tell."],
    incorrect: ["That's okay, mistakes help us learn. Want a hint?", "Not quite, and that's fine. Let's look at it together.", "Close! Read the error calmly; it's a clue, not a failure.", "No worries. Try one small change and check again."],
    levelup: ["A new level! I'm so proud of you.", "Level up! All those small steps added up.", "You reached a new level. Let's celebrate quietly — and keep going."],
  },
  cheerful: {
    greeting: ["Hiya! I'm {name}! Ready to learn something fun?", "Yay, you're here! Let's do this!", "Hello hello! Today's going to be a great study day!"],
    correct: ["Yatta! You got it!", "Woohoo! That's totally right!", "Amazing! High five! ✋", "Yes yes yes! You're on fire!"],
    incorrect: ["Oops! Almost! Let's try again together!", "Don't worry, even heroes miss sometimes! Again?", "So close! One more go — I believe in you!", "Hmm, not yet! Want a little hint?"],
    levelup: ["LEVEL UP! Sparkles everywhere! ✨", "Kyaa, a new level! You're incredible!", "Level up!! Let's keep the party going!"],
  },
  wise_mentor: {
    greeting: ["Greetings. I am {name}. Every master was once a beginner.", "Welcome. Let us choose today's path with care.", "Ah, you return. Curiosity is the best teacher."],
    correct: ["Correct. Understanding has taken root.", "Well reasoned. Remember how you got there.", "Just so. Knowledge grows by such steps.", "Right. Now ask yourself why it works."],
    incorrect: ["Not yet. An error is a lantern showing the way.", "Pause, and trace the program line by line.", "Wrong, but wisely attempted. What did you assume?", "Patience. Look again at the smallest detail."],
    levelup: ["A new level. The mountain grows smaller beneath you.", "You have advanced. Rest a moment, then climb on.", "Level gained. Your practice bears fruit."],
  },
  playful_rival: {
    greeting: ["Oh, it's you. I'm {name}. Think you can keep up today?", "Back again? Good. I was getting bored winning.", "Ready for a challenge? I won't go easy."],
    correct: ["Not bad… but can you beat it without hints?", "Hmph. Lucky shot? Prove it again.", "Okay, okay, that was good. Don't get cocky.", "Correct. I guess you're worth rivaling after all."],
    incorrect: ["Ha! Missed it. Go on, try again.", "Nope! But I know you can fix that.", "Wrong~ Want a hint, or are you too proud?", "Close, rival. Close isn't a win though."],
    levelup: ["What?! You leveled up? I'll catch up, just watch!", "Level up… fine, you earned it. This time.", "New level? Now it's getting interesting."],
  },
  cool_senpai: {
    greeting: ["Hey. I'm {name}. Let's keep it simple today.", "Yo. Pick a skill, I've got your back.", "Hey there. Short steps, clear head."],
    correct: ["Nice. Clean work.", "Yeah, that's it. Keep that rhythm.", "Correct. You make it look easy.", "Solid. Next one."],
    incorrect: ["Happens to everyone. Check the edge case.", "Not quite. Read the test output — it tells you a lot.", "Relax. Fix one thing, run it again.", "Almost. Want a quick hint?"],
    levelup: ["New level. Respect.", "Level up. Told you you'd get there.", "Nice, leveled up. Stay cool and keep going."],
  },
  shy_genius: {
    greeting: ["U-um, hi… I'm {name}. I'll help if you want…", "Oh! Hello… shall we study? Only if you like.", "H-hi again… I prepared some notes for you."],
    correct: ["Th-that's correct! Very… elegant.", "Oh! You got it. I knew you would… um.", "Correct. Your logic is really neat.", "Y-yes! Exactly right."],
    incorrect: ["Um… maybe check the loop bounds? Sorry…", "It's okay! I make mistakes too… often.", "Almost… would a small hint help?", "Not quite… but your idea was close, I think."],
    levelup: ["L-level up! Congratulations…!", "A new level… that's wonderful, really.", "You leveled up! I-I'm happy for you."],
  },
};

export type LineLanguage = "english" | "hinglish" | "hindi";
type LineTable = Record<CharacterPersonality, Record<LineEvent, string[]>>;

/** Roman-script Hindi + English, as many Indian learners text. */
export const HINGLISH_LINES: LineTable = {
  calm_friend: {
    greeting: ["Hi! Main {name} hoon. Aaj kya seekhna hai?", "Welcome back! Aaram se, ek step at a time chalenge.", "Namaste! Jo bhi topic chahiye, main yahin hoon."],
    correct: ["Bilkul sahi! Dekha, tum kar sakte ho.", "Bahut badhiya, ekdum sahi jawab.", "Sahi hai! Thoda saans lo aur enjoy karo."],
    incorrect: ["Koi baat nahi, galti se hi seekhte hain. Ek hint chahiye?", "Thoda sa miss hua, chalo saath mein dekhte hain.", "Tension mat lo, error ek clue hai. Ek chhota change try karo."],
    levelup: ["Naya level! Mujhe tum par garv hai.", "Level up! Chhote chhote steps ka kamaal hai.", "Wah, naya level mil gaya. Aise hi aage badhte raho."],
  },
  cheerful: {
    greeting: ["Hiii! Main {name}! Chalo kuch mazedaar seekhte hain!", "Yay, tum aa gaye! Aaj full masti wali padhai!", "Hello hello! Aaj ka din ekdum zabardast hoga!"],
    correct: ["Yatta! Ekdum sahi!", "Woohoo! Kya baat hai, perfect!", "Superb! High five do! ✋"],
    incorrect: ["Oops! Bas thoda sa reh gaya, phir se try karo!", "Koi na, heroes bhi miss karte hain! Ek baar aur?", "Itne paas! Mujhe pata hai tum kar loge!"],
    levelup: ["LEVEL UP! Chaaron taraf sparkles! ✨", "Naya level! Tum toh kamaal ho!", "Level up!! Party continue karte hain!"],
  },
  wise_mentor: {
    greeting: ["Namaste. Main {name} hoon. Har master kabhi beginner tha.", "Swagat hai. Aaj ka raasta soch samajh kar chunte hain.", "Aa gaye tum. Curiosity hi sabse bada teacher hai."],
    correct: ["Sahi. Samajh ab jad pakad rahi hai.", "Achha socha. Yaad rakhna yahan tak kaise pahunche.", "Bilkul. Ab khud se pucho, yeh kaam kyun karta hai?"],
    incorrect: ["Abhi nahi. Galti ek diya hai jo raasta dikhata hai.", "Ruko, aur program ko line by line trace karo.", "Dhairya rakho. Sabse chhoti detail phir se dekho."],
    levelup: ["Naya level. Pahaad ab chhota lag raha hai.", "Tum aage badh gaye. Thoda ruko, phir chadhai jaari.", "Level mila. Tumhari practice ka phal hai."],
  },
  playful_rival: {
    greeting: ["Oh, tum? Main {name}. Aaj mujhse aage nikal paoge?", "Phir aa gaye? Achha hai, main bore ho raha tha.", "Challenge ke liye ready? Main easy nahi jaunga."],
    correct: ["Bura nahi… par bina hint ke karke dikhao?", "Hmph. Lucky tha? Ek baar aur karo.", "Theek hai, achha tha. Zyada udo mat."],
    incorrect: ["Ha! Miss ho gaya. Chalo, phir se.", "Nahi! Par mujhe pata hai tum fix kar loge.", "Galat~ Hint chahiye, ya ego zyada hai?"],
    levelup: ["Kya?! Level up? Ruko, main bhi pakad lunga!", "Level up… theek hai, iss baar tumne kamaya.", "Naya level? Ab maza aayega."],
  },
  cool_senpai: {
    greeting: ["Hey. Main {name}. Aaj simple rakhte hain.", "Yo. Skill chuno, main saath hoon.", "Hey. Chhote steps, clear dimaag."],
    correct: ["Nice. Clean kaam.", "Haan, bas yahi. Yeh rhythm rakho.", "Sahi. Tum toh easy bana dete ho."],
    incorrect: ["Sabke saath hota hai. Edge case check karo.", "Thoda off hai. Test output padho, bahut kuch batata hai.", "Relax. Ek cheez fix karo, phir run karo."],
    levelup: ["Naya level. Respect.", "Level up. Bola tha na, ho jayega.", "Nice, level up. Cool raho, aage badho."],
  },
  shy_genius: {
    greeting: ["U-um, hi… main {name}. Agar chaho toh help kar doon…", "Oh! Hello… padhai karein? Agar tumhe theek lage.", "H-hi… maine tumhare liye kuch notes banaye hain."],
    correct: ["S-sahi hai! Kaafi… elegant.", "Oh! Ho gaya. Mujhe pata tha… um.", "Haan! Ekdum sahi."],
    incorrect: ["Um… shayad loop ki range check karo? Sorry…", "Koi baat nahi! Main bhi galti karti hoon… aksar.", "Bas thoda sa… ek chhota hint chalega?"],
    levelup: ["L-level up! Badhai ho…!", "Naya level… sach mein bahut achha.", "Tumhara level up hua! M-main khush hoon."],
  },
};

/** Hindi in Devanagari. */
export const HINDI_LINES: LineTable = {
  calm_friend: {
    greeting: ["नमस्ते! मैं {name} हूँ। आज क्या सीखना है?", "फिर से स्वागत है! आराम से, एक-एक कदम चलेंगे।", "मैं यहीं हूँ। जो भी विषय चाहो, चुन लो।"],
    correct: ["बहुत बढ़िया! ऐसे ही चलते रहो।", "बिल्कुल सही! देखा, तुम कर सकते हो।", "सही जवाब! थोड़ा रुककर इसका मज़ा लो।"],
    incorrect: ["कोई बात नहीं, गलती से ही सीखते हैं। एक संकेत चाहिए?", "थोड़ा सा चूक गए, चलो साथ में देखते हैं।", "घबराओ मत, एक छोटा बदलाव करके फिर देखो।"],
    levelup: ["नया लेवल! मुझे तुम पर गर्व है।", "लेवल अप! छोटे कदमों का कमाल है।", "नया लेवल मिल गया। ऐसे ही आगे बढ़ते रहो।"],
  },
  cheerful: {
    greeting: ["हाय! मैं {name}! चलो कुछ मज़ेदार सीखते हैं!", "वाह, तुम आ गए! आज की पढ़ाई मज़ेदार होगी!", "हैलो! आज का दिन शानदार होगा!"],
    correct: ["याता! एकदम सही!", "वाह! क्या बात है, परफ़ेक्ट!", "शानदार! हाई फ़ाइव! ✋"],
    incorrect: ["उफ़! बस थोड़ा सा रह गया, फिर से कोशिश करो!", "कोई बात नहीं, एक बार और?", "इतने पास! मुझे पता है तुम कर लोगे!"],
    levelup: ["लेवल अप! चारों तरफ़ चमक! ✨", "नया लेवल! तुम तो कमाल हो!", "लेवल अप!! चलो जश्न जारी रखें!"],
  },
  wise_mentor: {
    greeting: ["नमस्ते। मैं {name} हूँ। हर गुरु कभी शुरुआती था।", "स्वागत है। आज का रास्ता सोच-समझकर चुनें।", "तुम आ गए। जिज्ञासा ही सबसे अच्छा शिक्षक है।"],
    correct: ["सही। समझ अब जड़ पकड़ रही है।", "अच्छा सोचा। याद रखना, यहाँ तक कैसे पहुँचे।", "बिल्कुल। अब खुद से पूछो, यह क्यों काम करता है?"],
    incorrect: ["अभी नहीं। गलती एक दीया है जो रास्ता दिखाती है।", "रुको, और प्रोग्राम को लाइन दर लाइन देखो।", "धैर्य रखो। सबसे छोटी बात फिर से देखो।"],
    levelup: ["नया लेवल। पहाड़ अब छोटा लग रहा है।", "तुम आगे बढ़ गए। थोड़ा रुको, फिर चढ़ाई जारी।", "लेवल मिला। यह तुम्हारे अभ्यास का फल है।"],
  },
  playful_rival: {
    greeting: ["अरे, तुम? मैं {name}। आज मुझसे आगे निकल पाओगे?", "फिर आ गए? अच्छा है, मैं ऊब रहा था।", "चुनौती के लिए तैयार? मैं आसानी से नहीं हारूँगा।"],
    correct: ["बुरा नहीं… पर बिना संकेत के करके दिखाओ?", "हम्फ़। किस्मत थी? एक बार और करो।", "ठीक है, अच्छा था। ज़्यादा मत उड़ो।"],
    incorrect: ["हा! चूक गए। चलो, फिर से।", "नहीं! पर मुझे पता है तुम ठीक कर लोगे।", "गलत~ संकेत चाहिए, या घमंड ज़्यादा है?"],
    levelup: ["क्या?! लेवल अप? रुको, मैं भी पकड़ लूँगा!", "लेवल अप… ठीक है, इस बार तुमने कमाया।", "नया लेवल? अब मज़ा आएगा।"],
  },
  cool_senpai: {
    greeting: ["हे। मैं {name}। आज सरल रखते हैं।", "यो। स्किल चुनो, मैं साथ हूँ।", "हे। छोटे कदम, साफ़ दिमाग।"],
    correct: ["बढ़िया। साफ़ काम।", "हाँ, बस यही। यह लय बनाए रखो।", "सही। तुम तो आसान बना देते हो।"],
    incorrect: ["सबके साथ होता है। किनारे वाला केस जाँचो।", "थोड़ा गड़बड़ है। टेस्ट का नतीजा पढ़ो।", "आराम से। एक चीज़ ठीक करो, फिर चलाओ।"],
    levelup: ["नया लेवल। सम्मान।", "लेवल अप। कहा था न, हो जाएगा।", "बढ़िया, लेवल अप। शांत रहो, आगे बढ़ो।"],
  },
  shy_genius: {
    greeting: ["उ-उम, नमस्ते… मैं {name}। चाहो तो मदद कर दूँ…", "ओह! नमस्ते… पढ़ाई करें? अगर तुम्हें ठीक लगे।", "न-नमस्ते… मैंने तुम्हारे लिए कुछ नोट्स बनाए हैं।"],
    correct: ["स-सही है! काफ़ी… सुंदर।", "ओह! हो गया। मुझे पता था… उम।", "हाँ! एकदम सही।"],
    incorrect: ["उम… शायद लूप की सीमा जाँचो? माफ़ करना…", "कोई बात नहीं! मुझसे भी गलती होती है… अक्सर।", "बस थोड़ा सा… एक छोटा संकेत चलेगा?"],
    levelup: ["ल-लेवल अप! बधाई हो…!", "नया लेवल… सच में बहुत अच्छा।", "तुम्हारा लेवल अप हुआ! म-मैं खुश हूँ।"],
  },
};

const DEVANAGARI = /[\u0900-\u097F]/;
const HINGLISH_WORDS = /\b(hai|kya|kaise|nahi|nahin|mujhe|samajh|karo|batao)\b/i;

/** Which language the character's local lines use. "auto" mirrors the learner's last chat message. */
export function resolveLineLanguage(setting: TutorLanguage | undefined, lastUserMessage?: string | null): LineLanguage {
  if (setting === "english" || setting === "hinglish" || setting === "hindi") return setting;
  const t = lastUserMessage ?? "";
  if (DEVANAGARI.test(t)) return "hindi";
  if (HINGLISH_WORDS.test(t)) return "hinglish";
  return "english";
}

/** Deterministic line for (personality, event, seed, language). `{name}` is replaced with the character's name. */
export function pickLine(personality: CharacterPersonality, event: LineEvent, seed: number, name = "", lang: LineLanguage = "english"): string {
  const table = lang === "hinglish" ? HINGLISH_LINES : lang === "hindi" ? HINDI_LINES : CHARACTER_LINES;
  const lines = (table[personality] ?? table.calm_friend)[event];
  const i = Math.abs(Math.trunc(Number.isFinite(seed) ? seed : 0)) % lines.length;
  return lines[i].replace("{name}", name || "your tutor");
}
