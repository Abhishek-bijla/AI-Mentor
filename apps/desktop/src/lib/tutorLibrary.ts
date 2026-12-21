import type { TutorCharacter } from "../api/contract";
import type { TutorArtStyle } from "../components/TutorAvatar";
import { ACCESSORIES, EYE_COLORS, HAIR_COLORS, HAIR_STYLES, OUTFIT_COLORS, SKIN_TONES } from "./character";

type Collection = {
  name: string;
  names: string;
  style: TutorArtStyle;
  personality: TutorCharacter["personality"];
  palette: number;
};

export const TUTOR_COLLECTIONS: Collection[] = [
  { name: "Sea Voyagers", names: "Namiya,Lio,Sorae,Ciel,Marin,Tali,Orin,Iona,Kaiya,Vireo,Nereo,Sable,Marea,Elio,Sena,Calder,Luma,Cove,Amaya,Islet", style: "anime", personality: "cheerful", palette: 0 },
  { name: "Hidden Scouts", names: "Kaien,Natsuo,Ibara,Hotaru,Shiun,Tomae,Kohana,Itsuki,Kanna,Kozue,Mizuki,Akari,Ritsuo,Kotori,Suzu,Chika,Naoe,Hibana,Asahi,Ayame", style: "anime", personality: "playful_rival", palette: 1 },
  { name: "Spirit Keepers", names: "Liora,Enrai,Mirae,Tsukina,Yune,Sion,Oriha,Kazari,Neve,Saya,Yura,Kureha,Hoshino,Nagisa,Yuzuri,Miyori,Noemi,Eir,Neris,Solune", style: "anime", personality: "calm_friend", palette: 2 },
  { name: "Rune Knights", names: "Vesper,Adra,Finlo,Asterin,Brielle,Corin,Daro,Elian,Ferren,Garrick,Helia,Istren,Janna,Keir,Lazuli,Maven,Orla,Quill,Solin,Tarin", style: "manhwa", personality: "playful_rival", palette: 3 },
  { name: "Trail Seekers", names: "Fen,Rowan,Kitt,Tovi,Nelli,Fara,Arlen,Briar,Cora,Dain,Eska,Fennel,Gale,Halden,Indra,Jory,Koa,Linn,Moss,Nyla", style: "anime", personality: "cheerful", palette: 4 },
  { name: "Moon Scholars", names: "Jin-ae,Seon-woo,Yeo-rin,Min-sol,Yeon-ha,Ro-un,Ha-neul,Jae-in,Gyeo-ul,Dae-on,So-min,Ga-on,Yeo-jin,Hyun-seo,Bom-i,Yu-ri,Sae-byeok,Da-on,Bit-na,On-yu", style: "manhwa", personality: "shy_genius", palette: 5 },
  { name: "Star Pilots", names: "Astra,Vega,Aris,Nova,Lyrel,Io,Pyra,Altan,Kestrel,Lumen,Zora,Chroma,Dex,Ena,Ferro,Halcyon,Iris,Nyx,Rhea,Solace", style: "anime", personality: "cool_senpai", palette: 6 },
  { name: "Shadow Archivists", names: "Sang-yeol,Eun-chae,Ji-ho,Su-ah,Min-gyu,Dan-bi,Hye-on,In-seo,Do-yeon,Jae-sol,Seo-ha,Mi-ru,Cheol-min,Yun-bi,Beom,Hee-jun,Hyeon-jin,Si-un,Nae-ri,Ga-yun", style: "manhwa", personality: "wise_mentor", palette: 7 },
  { name: "Garden Alchemists", names: "Aven,Briony,Celina,Dahlia,Erin,Fia,Ginny,Halen,Ione,Juniper,Kina,Linden,Maple,Neroli,Oleya,Pearl,Reva,Saffron,Thalia,Verna", style: "anime", personality: "calm_friend", palette: 8 },
  { name: "Dawn Guardians", names: "Saeran,Yeha,Do-hyun,Senri,Ariun,Chae-on,Maevi,Bada,Yeo-jun,Tae-rin,Eun-sol,Harin,Kyro,Nael,Raon,Si-yul,Unha,Vella,Wren,Zoen", style: "manhwa", personality: "wise_mentor", palette: 9 },
];

export const TUTOR_LIBRARY = TUTOR_COLLECTIONS.flatMap((collection) =>
  collection.names.split(",").map((name, index) => {
    const offset = collection.palette;
    const character: TutorCharacter = {
      name,
      personality: collection.personality,
      hair_style: HAIR_STYLES[(index + offset * 2) % HAIR_STYLES.length],
      hair_color: HAIR_COLORS[(index * 3 + offset) % HAIR_COLORS.length],
      eye_color: EYE_COLORS[(index + offset * 3) % EYE_COLORS.length],
      skin_tone: SKIN_TONES[(Math.floor(index / 3) + offset) % SKIN_TONES.length],
      outfit_color: OUTFIT_COLORS[(index * 3 + offset * 2) % OUTFIT_COLORS.length],
      accessory: ACCESSORIES[(Math.floor(index / 2) + offset) % ACCESSORIES.length],
    };
    return { character, collection: collection.name, style: collection.style };
  }),
);

