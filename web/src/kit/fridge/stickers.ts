import type { FridgeCategory, FridgeItem } from './types'

// Names and aliases share one longest-match index. Colors follow the same light direction.
const library = {
  tomato: ['番茄|西红柿|圣女果|西红柿仔|tomato', '#ff8761', '#ba1810'],
  broccoli: ['西兰花|西蓝花|绿花椰菜|青花菜|broccoli', '#9bda52', '#146031'],
  lettuce: ['生菜|球生菜|莴苣|罗马生菜|lettuce', '#d9f888', '#4b9e2d'],
  bok_choy: ['青菜|小白菜|白菜|油菜|上海青|小棠菜|bok choy', '#87d757', '#166234'],
  carrot: ['胡萝卜|红萝卜|胡罗卜|carrot', '#ffc250', '#e45215'],
  potato: ['土豆|马铃薯|洋芋|potato', '#ffda93', '#b27232'],
  eggplant: ['茄子|紫茄|长茄|eggplant|aubergine', '#9161af', '#291434'],
  green_pepper: ['青椒|青辣椒|绿甜椒|青柿子椒|green pepper', '#91dd43', '#167132'],
  red_pepper: ['红椒|红辣椒|辣椒|小米辣|红甜椒|red pepper|chili', '#ff7960', '#b4121b'],
  scallion: ['葱|青葱|大葱|小葱|香葱|scallion|green onion', '#92cc57', '#226533'],
  ginger: ['姜|生姜|姜块|ginger', '#ffe3a0', '#bc7639'],
  garlic: ['蒜|大蒜|蒜头|蒜瓣|garlic', '#fff8e4', '#c39b90'],
  egg: ['鸡蛋|鸡子|土鸡蛋|鲜蛋|egg', '#fff0ce', '#b96525'],
  milk: ['鲜奶|牛奶|纯牛奶|鲜牛乳|牛乳|milk', '#fffefa', '#bed6e5'],
  pork: ['猪肉|里脊肉|五花肉|猪里脊|pork', '#ffbfa0', '#cc5152'],
  beef: ['牛肉|牛排|牛腩|肥牛|牛里脊|beef|steak|sirloin', '#ff8372', '#9f1b28'],
  chicken: ['鸡肉|鸡腿|鸡胸肉|鸡翅|chicken', '#ffcc8d', '#ad4922'],
  fish: ['鱼|鲈鱼|鳕鱼|海鱼|fish', '#97e0e0', '#285e8c'],
  shrimp: ['虾|虾仁|基围虾|对虾|shrimp|prawn', '#ffbc8c', '#e34519'],
  tofu: ['豆腐|豆干|豆腐干|tofu', '#fffce4', '#ddba7e'],
  mushroom: ['香菇|口蘑|蘑菇|鲜菇|冬菇|mushroom|shiitake', '#ebba85', '#663216'],
  apple: ['苹果|红富士|花牛果|apple', '#ff9477', '#b51c28'],
  lemon: ['柠檬|青柠|lemon|lime', '#fff88e', '#eeb000'],
  avocado: ['牛油果|鳄梨|酪梨|avocado', '#e2ef72', '#5b9727'],
  strawberry: ['草莓|strawberry|strawberries', '#ff8991', '#c80b35'],
  cucumber: ['黄瓜|青瓜|小黄瓜|cucumber', '#9ace50', '#115f34'],
  corn: ['玉米|苞米|包谷|甜玉米|corn|maize', '#ffec79', '#eb8b08'],
  daikon: ['白萝卜|萝卜|水萝卜|daikon|radish', '#ffffff', '#ccd9cd'],
  juice: ['果汁|橙汁|饮料|橘子汁|orange juice|juice', '#ffe270', '#f08709'],
  soy: ['酱油|生抽|老抽|醋|蚝油|酱料|soy sauce|vinegar', '#ae6235', '#331814'],
  honey: ['蜂蜜|洋槐蜜|蜜糖|honey', '#ffdc5e', '#cb6800'],
  leftovers: ['剩菜|熟食|红烧肉|炒菜|剩饭|便当|leftover|braised pork', '#fbfffd', '#6595ae'],
  rice: ['大米|香米|面粉|小米|谷物|rice|flour', '#f8d992', '#ad6625'],
  grapes: ['葡萄|红提|提子|巨峰|grape', '#b580b7', '#502053'],
  cheese: ['奶酪|芝士|起司|干酪|cheese|emmental', '#ffeb83', '#ec910d'],
  dumplings: ['包子|小笼包|饺子|蒸饺|水饺|dumpling|baozi', '#fffadf', '#cf9d5f'],
  salmon: ['三文鱼|鲑鱼|salmon', '#ffb780', '#d94b27'],
  yellow_pepper: ['黄椒|黄甜椒|彩椒|黄柿子椒|yellow pepper', '#ffeb61', '#eb8a00'],
  tea: ['茶|绿茶|乌龙茶|tea', '#bbed86', '#398856'],
  orange: ['橙子|橘子|柑橘|柑子|脐橙|orange', '#ffda5c', '#ea6612'],
} as const

export type StickerKey = keyof typeof library
export const stickerKeys: readonly StickerKey[] = Object.freeze(Object.keys(library) as StickerKey[])
export function stickerName(key: StickerKey) {
  return library[key][0].split('|')[0]
}
export function stickerColors(key: StickerKey) {
  return library[key].slice(1)
}
const aliases = stickerKeys
  .flatMap((key) => library[key][0].split('|').map((term) => ({ key, term })))
  .sort((a, b) => b.term.length - a.term.length)
const defaults: Record<FridgeCategory, StickerKey> = {
  vegetable: 'bok_choy',
  meat: 'beef',
  seafood: 'fish',
  fruit: 'apple',
  dairy_egg: 'egg',
  drink: 'juice',
  condiment: 'soy',
  cooked: 'leftovers',
  other: 'rice',
}
export function resolveSticker(item: Pick<FridgeItem, 'category' | 'name' | 'stickerKey'>): StickerKey {
  const key = item.stickerKey?.trim()
  if (key && Object.hasOwn(library, key)) return key as StickerKey
  const name = item.name.toLowerCase().replaceAll(/\s+/g, ' ')
  return aliases.find(({ term }) => name.includes(term))?.key ?? defaults[item.category]
}
