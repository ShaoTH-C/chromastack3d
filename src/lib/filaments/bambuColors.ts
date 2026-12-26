// from filaments_color_codes.json in Bambu Studio 02.06

import { hexToRgb, rgbToLab } from '../color/conversion';

export type BambuLine = 'PLA Basic' | 'PLA Matte' | 'PLA Lite';

// on the photographed stacks 4 to 6 fits the bright colours, 0.5 or less fits black
export function typicalTd(hex: string): number {
  const { l, a, b } = rgbToLab(hexToRgb(hex));
  const vivid = Math.min(1, Math.hypot(a, b) / 30);
  const grey = 0.5 + 3.5 * (l / 100) ** 2;
  return Math.round((vivid * 4 + (1 - vivid) * grey) * 10) / 10;
}

export type BambuColor = [code: number, hex: string, en: string, zh: string];

export const BAMBU_COLORS: Record<BambuLine, BambuColor[]> = {
  'PLA Basic': [
    [10100, '#ffffff', 'Jade White', '玉石白'],
    [10101, '#000000', 'Black', '黑色'],
    [10102, '#a6a9aa', 'Silver', '银色'],
    [10103, '#8e9089', 'Gray', '灰色'],
    [10104, '#d1d3d5', 'Light Gray', '浅灰'],
    [10105, '#545454', 'Dark Gray', '深灰'],
    [10200, '#c12e1f', 'Red', '红色'],
    [10201, '#f7e6de', 'Beige', '杏色'],
    [10202, '#ec008c', 'Magenta', '品红'],
    [10203, '#f55a74', 'Pink', '粉色'],
    [10204, '#f5547c', 'Hot Pink', '桃红色'],
    [10205, '#9d2235', 'Maroon Red', '胭脂红'],
    [10300, '#ff6a13', 'Orange', '橙色'],
    [10301, '#ff9016', 'Pumpkin Orange', '南瓜橙'],
    [10400, '#f4ee2a', 'Yellow', '黄色'],
    [10401, '#e4bd68', 'Gold', '金色'],
    [10402, '#fec600', 'Sunflower Yellow', '暖黄色'],
    [10500, '#164b35', 'Green', '墨绿'],
    [10501, '#00ae42', 'Bambu Green', '拓竹绿'],
    [10502, '#3f8e43', 'Mistletoe Green', '圣诞绿'],
    [10503, '#becf00', 'Bright Green', '苹果绿'],
    [10601, '#0a2989', 'Blue', '蓝色'],
    [10602, '#5b6579', 'Blue Gray', '蓝灰'],
    [10603, '#0086d6', 'Cyan', '青色'],
    [10604, '#0056b8', 'Cobalt Blue', '钴蓝色'],
    [10605, '#00b1b7', 'Turquoise', '松石绿'],
    [10700, '#5e43b7', 'Purple', '紫色'],
    [10701, '#482960', 'Indigo Purple', '绀紫色'],
    [10800, '#9d432c', 'Brown', '棕色'],
    [10801, '#847d48', 'Bronze', '青铜'],
    [10802, '#6f5034', 'Cocoa Brown', '可可棕'],
  ],
  'PLA Matte': [
    [11100, '#ffffff', 'Ivory White', '象牙白'],
    [11101, '#000000', 'Charcoal', '炭黑'],
    [11102, '#9b9ea0', 'Ash Gray', '岩石灰'],
    [11103, '#cbc6b8', 'Bone White', '骨白'],
    [11104, '#757575', 'Nardo Gray', '枪灰色'],
    [11200, '#de4343', 'Scarlet Red', '猩红'],
    [11201, '#e8afcf', 'Sakura Pink', '樱花粉'],
    [11202, '#bb3d43', 'Dark Red', '暗夜红'],
    [11203, '#b15533', 'Terracotta', '砖红色'],
    [11204, '#950051', 'Plum', '莓果紫'],
    [11300, '#f99963', 'Mandarin Orange', '橘橙'],
    [11400, '#f7d959', 'Lemon Yellow', '柠檬黄'],
    [11401, '#e8dbb7', 'Desert Tan', '沙漠黄'],
    [11500, '#61c680', 'Grass Green', '草绿'],
    [11501, '#68724d', 'Dark Green', '暗夜绿'],
    [11502, '#c2e189', 'Apple Green', '果绿色'],
    [11600, '#0078bf', 'Marine Blue', '海蓝'],
    [11601, '#a3d8e1', 'Ice Blue', '冰蓝'],
    [11602, '#042f56', 'Dark Blue', '暗夜蓝'],
    [11603, '#56b7e6', 'Sky Blue', '天蓝色'],
    [11700, '#ae96d4', 'Lilac Purple', '丁香紫'],
    [11800, '#d3b7a7', 'Latte Brown', '拿铁褐'],
    [11801, '#7d6556', 'Dark Brown', '暗夜棕'],
    [11802, '#4d3324', 'Dark Chocolate', '深棕色'],
    [11803, '#ae835b', 'Caramel', '沙棕色'],
  ],
  'PLA Lite': [
    [16100, '#000000', 'Black', '黑色'],
    [16101, '#999d9d', 'Gray', '灰色'],
    [16102, '#8c8b8c', 'Dark Gray', '深灰'],
    [16103, '#ffffff', 'White', '白色'],
    [16200, '#c6001a', 'Red', '深红色'],
    [16301, '#ff671f', 'Orange', '橙色'],
    [16400, '#efe255', 'Yellow', '黄色'],
    [16401, '#ffb549', 'Sunflower Yellow', '橙黄色'],
    [16501, '#00bb31', 'Green', '绿色'],
    [16600, '#4dafda', 'Cyan', '天蓝色'],
    [16601, '#004ea8', 'Blue', '蓝色'],
    [16700, '#ecc3b2', 'Matte Beige', '浅肤色'],
    [16800, '#745335', 'Cocoa Brown', '棕色'],
  ],
};

export const officialNames = new Map<string, { zh: string; en: string }>();
for (const [line, rows] of Object.entries(BAMBU_COLORS)) {
  for (const [, , en, zh] of rows) {
    const names = { zh: `${line} ${zh}`, en: `${line} ${en}` };
    officialNames.set(names.zh, names).set(names.en, names);
  }
}
