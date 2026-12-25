import type { Tag } from './intake-words.ts'

/**
 * A report a model may help with has one shape: the van or the road first, what happened to it in one clause of words
 * the rules do not know, and one exact time. This file checks the shape on marked text (`V` van, `S` site, `T` time).
 * It decides what is worth asking a model. It is not what keeps a wrong change out: a model only ever leads to a question.
 */

/** Phrases that may surround the time in an open report. Any other word there, such as "20 minutes, that is untrue", breaks the shape. */
const allowed: Tag[] = ['length', 'out', 'place', 'road', 'cause', 'engine', 'repair', 'filler', 'arrived', 'came']

const fixing = '(?:fix|repair|mend|patch|swap|change|replace|clear|move|sort|pull|dig|tow|free|seal|cool|straighten)'
const part = '(?:tow|winch|jump|tube|tires?|wheel|part|belt|battery|hose)'
const tail = new RegExp(`(?<=T) (?:extra|lost|or so|(?:in|at) the (?:shop|garage|mechanic)|to ${fixing}(?: (?:it|that|them|(?:a|the|its) ${part}))?(?: (?:up|out|off|down|away))?|for (?:a |the )?(?:new )?${part})(?=[\\s.!]*$)|(?<=T)(?:處理|清理?|左右|上下)(?=[\\s.!]*$)`, 'u')
const lead = /(?:[\s,]*(?:\b(?:and|it|that|this|which|it'll|that'll)\s+)*\b(?:(?:will|'ll)\s+)?(?:loses?|losing|costs?(?: us)?|costing us|needs?|takes?|add|adds|figure|for)\s+|,?\s*(?=[換吊修車師說會要得需多耽損清])(?:換(?:一?[條顆個組]|新的?|輪?胎|電池|皮帶)|吊車|修?車廠|師傅)?說?(?:會|要|得|需要?)*(?:多花|多|耽擱|損失|清|修)?了?\s*)(?=T\b|T(?=\p{Script=Han}))/u
const estimate = /\b(?:about|around|roughly|approximately|approx\.?)\s+(?=T)|(?:大概|大約|約|差不多)(?:還?要|需要?|得)?\s*(?=T)/u

/** Two ways to lose time that hold a word with another meaning: "back" often means repaired, and 路 a closed road. */
const detour = /\b(?:went|goes|going|turn(?:ed|ing)|doubl(?:ed|ing)) back for\b/u
const wrongWay = /(?<=[繞走開跑]\p{Script=Han}?)路/u

/** The report with a plain time at its end, so that only the description is left to understand. */
export const withPlainTime = (text: string) => text.replace(tail, '').replace(estimate, '').replace(lead, ', ').replace(detour, 'fetching').replace(wrongWay, '')

/**
 * Words between the van and the time that say it is not so, not now, not sure, or not a report. The rules know many already.
 * This list adds the ones they would only call unknown. It can never be complete.
 */
const unsettled = new RegExp([
  "\\b(?:will|won't|would|could|should|may|might|must|shall|can|cannot|ought|going|gonna|about to|if|or|either|whether|unless|until|than|like|as|for|to(?! S))\\b",
  // Any other word on -ly may be a doubt: seemingly, rarely, hypothetically.
  '\\b(?!(?:belly|fly|rally|only|badly|completely|totally|fully|entirely|suddenly|slowly|severely|heavily)\\b)\\p{L}+ly\\b',
  '\\b(?:almost|seldom|somewhat|sort|kind|maybe|perhaps|risk\\w*|ha(?:ha)+|lol)\\b',
  '\\b(?:last|next|ago|year|years|month|months|week|weeks|day|days|night|morning|evening|afternoon|weekend|decade|century|ever|once|often|sometimes|usually|always|again|every|each|since|before|after|earlier|later|soon|eventually|already|was|were|been|had|did|used|formerly|past|future|history|january|february|march|april|june|july|august|september|october|november|december|spring|summer|autumn|winter|christmas)\\b',
  '\\b(?:true|untrue|truth|false|falsely|lie|lies|lied|lying|liar|joke|jokes|joking|kidding|prank|fake|faked|hoax|rumou?rs?|fiction|fictional|dream\\w*|nightmares?|imagin\\w*|pretend\\w*|story|stories|tale|movies?|films?|tv|show|shows|series|episode|games?|videos?|cartoon|book|novel|song|poem|news|newspaper|article|theory|theoretically|practice|wrongly|mistakenly|not|never|no|none|without|instead)\\b',
  '\\b(?:hope\\w*|wish\\w*|want\\w*|fear\\w*|worr\\w*|think\\w*|thought|believ\\w*|guess\\w*|suppose\\w*|assum\\w*|expect\\w*|plan\\w*|intend\\w*|threat\\w*|promis\\w*|offer\\w*|ask\\w*|say|says|said|tell|tells|told|claim\\w*|call\\w*|write|written|mark\\w*|set|put|list\\w*|treat\\w*|count\\w*|consider\\w*|report\\w*|forget|answer|option\\w*|please|let|make|note|remember|danger|liable|likely|prone|tend\\w*|able|ready|due)\\b',
  '\\b(?:avoid\\w*|dodg\\w*|escap\\w*|surviv\\w*|recover\\w*|miss(?:es|ed|ing)? (?!the exit|its exit|the turn|its turn|a turn|an exit)|stopped \\w+ing|finished|done|ended|over(?! (?:a|an|the|some|on)\\b)|past|passed|passing|early|ahead|sav(?:es?|ed|ing)|gain(?:s|ed)?|made up|beat|clear of|out of (?:the|a|an)|free of|freed|fixed|solved|driver\\w*|crew)\\b',
  '\\b(?:in|within|after|by|at|until|till|from|before)\\s+T\\b|T(?:以|之)?[後內裡前]',
  '去年|前年|今年|明年|年|月|週|昨|前天|明天|後天|以前|從前|曾|每|常|偶爾|有時|原本|本來|當年|小時候|過去|未來|將來|剛才|早就|已',
  '搞不好|說不定|萬一|要是|如果|假如|或|還是|可能|也許|恐怕|怕|差點|險|疑|幾乎|快要|像|似乎|彷彿|應該|大概|大約|會(?!車)|能|想|希望|但願|最好|打算|準備|計畫|計劃|擔心|以為|覺得|猜',
  '假|騙|謊|玩笑|哈|鬧|夢|故事|電影|電視|影片|新聞|報紙|報導|小說|漫畫|遊戲|電玩|歌|謠|傳說|聽說|據說|理論',
  '不|沒|無|別|未|非|否|勿|請|把|當作|當成|算作|寫成|寫|標|記|設|列|選|回答|答|忽略|忘|命令|說|講|叫|問|讓',
  '閃過|躲|避|[換修]好|脫困|脫離|離開|好了|完了|結束|解決|通過|經過|路過|看到|看見|提早|提前|省|該|司機|駕駛|助手|隨車',
].join('|'), 'u')

const joins = /[,;.!、。]|\b(?:and|but|while|then|also|plus|because|so|since|when|where|who|whose|which|that)\b|而|並|且|但|還|又|也|所以|因為|同時|然後|結果|另外/gu
const unread = /[\p{Ll}\p{Lo}]/u

/** `rest` is the text after the rules marked what they know, letter for letter. */
export function hasOpenShape(text: string, rest: string, tags: Set<Tag>, about: 'V' | 'S') {
  if ([...tags].some(tag => !allowed.includes(tag)) || /[^\p{L}\s,.!'’-]/u.test(text) || unsettled.test(text)) return false
  const clauses: { text: string; rest: string }[] = []
  let from = 0
  for (const { index, 0: join } of [...text.matchAll(joins), { index: text.length, 0: '' }]) {
    clauses.push({ text: text.slice(from, index).trim(), rest: rest.slice(from, index) })
    from = index + join.length
  }
  const [first, ...others] = clauses.filter(clause => clause.text)
  // One clause tells what happened, and it is about this van or this road. A second one may be a second event.
  return first !== undefined && /T[\s.!]*$/u.test(text) && (unread.test(first.rest) || tags.has('cause')) && others.every(clause => !unread.test(clause.rest)) &&
    (about === 'V' ? /^(?:the )?V(?!\p{Lu})/u.test(first.text) && !tags.has('road') : first.text.includes('S') && (tags.has('road') || /\b(?:way|bridge)\b|橋/u.test(first.text)))
}
