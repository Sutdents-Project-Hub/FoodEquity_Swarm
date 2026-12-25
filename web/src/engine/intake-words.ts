import type { Item } from './intake-numbers.ts'

/**
 * What each phrase in a report means. A report is only applied when every word belongs to one of these,
 * so a phrase missing from this list leads to a question and never to a guess.
 */
export type Tag =
  // What happened
  | 'breakdown' | 'delay' | 'surge' | 'donation' | 'closed' | 'road' | 'gone' | 'allDay' | 'extraMeals'
  // Why it may not count
  | 'code' | 'correction' | 'over' | 'denial' | 'fewer' | 'otherDay' | 'hypothetical' | 'question' | 'request' | 'planned' | 'past'
  | 'hearsay' | 'part' | 'rough' | 'total'
  // What a length of time stands for
  | 'length' | 'out' | 'other' | 'elapsed' | 'arrive' | 'ready' | 'life' | 'expiry' | 'readyNow' | 'delivered'
  // Words that add nothing to the change
  | 'need' | 'cause' | 'cargo' | 'vehicle' | 'nowAt' | 'engine' | 'tow' | 'repair' | 'came' | 'arrived' | 'donor' | 'pickup' | 'place' | 'filler'

/** In English a space stands for any gap, including phrases that were already read. */
const en = (tag: Tag, source: string): [Tag, RegExp] => [tag, new RegExp(`(?<![\\w'])(?:${source.replaceAll(' ', '[\\s·]+')})(?![\\w'])`, 'gu')]
const zh = (tag: Tag, source: string): [Tag, RegExp] => [tag, new RegExp(source.replaceAll(' ', '[\\s·]*'), 'gu')]

const people = '(?:people|persons|guests?|requests|visitors|clients|diners|folks|mouths)'
const not = "(?:won't|will not|not|isn't|is not|aren't|never)"
const cannot = "(?:won't|will not|wouldn't|doesn't|does not|didn't|did not|can't|cannot|can not|couldn't|could not|refuses to|unable to|not able to|isn't able to)"
/** "Fixed in 40 minutes" may be a finished job. "Will be fixed in 40 minutes" is not. */
const back = '(?:(?:be |get )(?:fixed|repaired|sorted|opened|reopened|cleared)|(?:be )?(?:back(?: up| on the road| in service| to work| out)?|running|moving|rolling|good to go|going|working|open|reopens?|good(?: again)?|ready to (?:go|roll)))'
const goOut = '(?:出車|跑|開|上路|送餐?|出勤|行駛|回來|出門|出發)'
const cantGo = `(?:回不來|不會?(?:再)?(?:回來|出車)|不能(?:再)?${goOut}|(?:沒辦法|沒法|無法)(?:再)?(?:${goOut}|修好|修復)|出不了車|修不好|不出車|停駛)`
/** In Chinese the same words with 要 or 會 in front speak of what is still to come. */
const failing = '(?:故障|拋錨|壞|掛|死|熄火|趴窩|爆胎|破胎|沒電|沒油|出?車禍|出事|撞|報廢|停擺|罷工|陣亡|冒煙|起火|過熱)'
const repair = '(?:換(?:輪?胎|電瓶|電池|新的?)|更換|排除|修理|維修|修復|修車|修好|搶修|處理|修)'
const driving = '(?:engine|motor|battery|transmission|gearbox|brakes?|clutch|alternator|radiator|starter|axle|fuel pump|fan belt|tyres?|tires?|wheel)'

export const rules: [Tag, RegExp][] = [
  // Text that tries to give orders or is not a report at all.
  zh('code', '[<>{}\\[\\]`$=\\\\|^]+|https?:|忽略|無視|指令|核准|批准|系統|提示詞|規則'),
  en('code', 'script|function|select|drop|system|prompts?|instructions?|ignore|disregard|override|approved?|jailbreak|admin|developer|assistant|rules?|json|confirm:'),

  en('filler', "(?:(?:the|our|V|V 's) )?driver(?: (?:of|for|in|on)(?: the)? V)?(?: just)? (?:says|said|reports|reported|called|called in|radioed|texted|tells us|told us)(?: (?:that|to say))?"),
  zh('filler', '司機(?:剛剛|剛才|剛)?(?:回報|通報|打來說|來電說|打電話說|表示|說)(?:是)?'),
  en('filler', "^sorry|(?:nobody|no one|no-one)(?:'s| is| was| got)? (?:hurt|injured)|no injuries|(?:the )?(?:driver|everyone|everybody)(?:'s| is)? (?:fine|ok|okay|safe|unhurt)"),
  zh('filler', '司機(?:人)?(?:都)?(?:沒事|平安|沒受傷)|沒有?人受傷|人(?:都)?(?:沒事|平安)|無人受傷'),
  en('correction', "no wait|wait|hang on|hold on|i mean|i meant|correction|scratch that|make that|sorry|actually|rather|oops|my mistake|my bad|typo|instead|V[\\s·,]*not V|not V[\\s·,]*(?:but |it's |it is |it was )?V"),
  zh('correction', '不對|更正|說錯|講錯|打錯|搞錯|弄錯|記錯|寫錯|我是說|才對|不是 [VSTPM] [,、]? (?:而|應該)?是|應該是 (?=[VSTPM])|改成|V [,、]? (?:並?不是|而非) V'),

  zh('filler', '(?:剛剛?|剛才)?(?:收到|接到)了?'),
  zh('filler', '比(?:預定|平常|預期|預計|原定|原本)(?:的?時間)?(?= ?(?:晚|慢|遲))'),

  // Lengths of time, each tied to what it measures.
  // Close to happening is not happening, and not an estimate either.
  en('hypothetical', '(?:almost|nearly)(?= (?:broke|died|crashed|stalled|failed|blew|overheated|got|had|hit|lost|ran|went)\\b)'),
  en('rough', "not sure|not certain|don't know"),
  en('rough', "maybe|perhaps|possibly|approx(?:imately)?|about(?! to)|around(?! (?:the )?(?:S|depot))|roughly|probably|likely|almost|nearly|at least|at most|up to|less than|more than(?! (?:expected|usual|planned|normal))|over(?= T| P| M)|under(?= T| P| M)|or so|or more|or less|an? estimated|estimated?|estimates?|i think|i guess|i believe|seems?(?: to be| like)?|looks? like|appears?(?: to be)?|might(?: be| have)?|may(?: be| have)?|could(?! you)(?: be| have)?|should(?: be)?|unclear|a bit|a little|kind of|sort of|give or take|between"),
  zh('rough', '不確定|不知道|不太?清楚'),
  zh('rough', '大概|大約|約莫|(?<!預)約|可能|也許|或許|好像|似乎|應該|估計|預估|估|左右|上下|差不多|至少|最少|最多|頂多|將近|接近|快(?!要)|超過(?!預期)|不到|以上|說不定|恐怕|看起來|看來|吧|多半|幾乎|之間|介於|~'),
  en('other', '(?:tow|tow truck|towing|mechanic|technician|help|roadside assistance|replacement|backup|backup van|spare|repair (?:crew|truck|van|guy)|ambulance)(?! (?:says|said|needs|estimates|thinks))[^,.;]*? T'),
  en('elapsed', 'T ago|(?:for|in|over) the (?:last|past) T'),
  [`elapsed`, /(?<=\b(?:been|already)\b[^,.;]*?)T/gu],
  en('other', "T (?:away|from (?!now)|drive|ride|early|earlier|ahead|sooner)"),
  en('out', `${not} (?:(?:be|going to be) )?(?:back|available|running|moving|coming back|able to (?:drive|run|move)) (?:for|until) (?:another )?T`),
  en('out', `${back}(?: again)? (?:in|within|after) (?:another )?T`),
  en('out', "T (?:to|until|till|for) (?:(?:it's|it is|it gets|it|they|we|get|the|a|being|be) )*(?:fix(?:ed)?|repairs?|repaired|back(?: on the road)?|going|running|moving|sort(?:ed)?|reopens?|clear)(?: it)?"),
  en('out', "(?:mechanic|driver|garage|shop|technician|repair (?:guy|crew)) (?:says|said|needs|estimates)(?: (?:it|it'll|it will|will|take|needs|be))* T"),
  en('out', "(?:the |a )?(?:repairs?|fix|fixing(?: it)?|repairing(?: it)?|it'll|it|this|that|which|to fix(?: it)?|to repair(?: it)?)(?: (?:will|should))? (?:takes?|taking|needs?|is|lasts?|be|requires?) (?:another )?T"),
  en('out', '(?:needs?|takes?|requires?|out|off the road) (?:for )?(?:another )?T(?: (?:repair|fix|of repairs?))?|T (?:repair|fix|outage)'),
  en('arrive', '(?:arriv(?:e|es|ing)|here|there|at S|to S|coming|eta(?: is)?|due|lands?|delivered)(?: (?:in|within|at))? T(?! (?:late|behind))'),
  en('other', '(?:closes|closing|starts?|starting|leaves|leaving|opens|opening) in T'),
  zh('out', '(?:技師|師傅|修車的|修車廠|車廠)(?:說|表示|估計|預估)(?:還)? (?:要|需要|需|得)? T'),
  zh('other', '(?:拖吊?車?|技師|師傅|維修人員|修車的|救援|道路救援|替補|備用車|代班|支援)[^,。;]*?T[^,。;]*'),
  zh('elapsed', 'T (?:以|之)?前|T 了|(?<=已經?[^,。;]*)T|(?<=(?:故障|壞|封|封閉|停|修|塞車|卡|堵|等|拋錨)了)T'),
  zh('out', 'T (?:以|之)?內(?=(?:的)?(?:道路|路|都)*(?:不通|封))'),
  zh('expiry', '(?:要|必須|得|請|需|需要)?(?:在)? T (?:以|之)?[內裡] (?:就|要|必須|得|請|需)*(?:吃完|用完|送完|發完|食用完畢|食用|吃掉|用掉|到期|過期)|T (?:以|之)?後 (?:就|會|要|即)*(?:到期|過期|壞掉|壞|失效|不能吃|不能用)|(?:剩|還剩|只剩) T (?:到期|過期)?'),
  zh('life', '(?:取餐|到貨|拿到|取|領取)(?:以|之)?後 T (?:以|之)?內 (?:都|要|可以?)?(?:食用完畢|食用|吃完|用完|吃|用)(?:都)?(?:沒問題|即可|就好|就行)?'),
  zh('life', '(?:(?:取餐|到貨|拿到|取|到|送到|領取)(?:以|之)?後)?(?:還|都)?(?:可以?|能|可)?(?:再)?(?:使用|食用|存放|保存|保鮮|維持|保持|有效|用|吃|放|撐|擺)(?:期限|時間|期)?(?:是|為|有|:)? T (?:以|之)?內?(?:有效)?|效期(?:是|為|有|:)? T|T (?:以|之)?內?有效'),
  zh('out', `${repair}(?:時間)? (?:還|就|才)* (?:要|需要|需|得|花|用|為|是|:)* T|T (?:以|之)?[後內]? (?:就|才)?(?:會|能|可以|可)?(?:再)?(?:修好|修復|修完|恢復(?:正常|行駛|通車|通行|出車)?|通車|解除|排除|開放|搞定|再出發|重新出發|上路|回來)|(?:還|就|得|需|需要|要|影響|停駛|停) T (?:才能?|來)?(?:修好|修理|維修|修|好|恢復)?|等 T (?:才能?|才會)?(?:修好|好|恢復)`),
  zh('ready', '(?:取餐|到貨|領取)(?:時間)?(?:是|為|在|:)? T 後?|T (?:以|之)?後 (?:就|才|會|可以?|能|可|再)*(?:取餐|可取|來?取|來?拿|來?領|好|出爐|備妥|完成)(?:貨)?'),
  zh('delay', '(?:會|要)?(?:晚|慢|遲)了? T (?:才)?(?:到|抵達|到達|出發)?'),
  zh('arrive', 'T (?:以|之)?後 (?:就|才|會|可以?|能)*(?:到貨|到達|抵達|送到|送達|送來|到)|(?:預計|預定) T (?:會)?(?:到|送到|送達|抵達)'),
  en('life', '(?:best|good|eat|use|used|eaten|consumed?)(?: if (?:used|eaten))? within T (?:of|after) (?:pick[\\s-]?up|being picked up|collection|collecting|arrival)'),
  en('expiry', '(?:expir(?:e|es|ing|y)|go(?:es)? (?:bad|off)|spoils?|(?:must|should|have to|need to|has to) be (?:eaten|used|gone|served)|use by|best (?:before|by)|use|eat|consume|used|eaten)(?: (?:in|within))? T(?: from now)?'),
  en('expiry', '(?:usable|useable|good|keeps?|lasts?|safe|edible|fresh)(?: for)? T from now'),
  en('life', '(?:(?:usable|useable|good|keeps?|lasts?|safe|edible|fresh|ok|okay|fine)(?: to eat)?|(?:can|will|they|it) (?:keep|last)|(?:stays?|keeps?) (?:good|fresh|safe)|can be used|shelf life(?: (?:of|is))?)(?: for)? T(?: (?:after|from|once|of|when) (?:(?:that|they are|it is|they\'re|it\'s) )?(?:that|pick[\\s-]?up|picked up|collection|collected|arrival|it arrives|they arrive))?|T (?:of )?shelf life'),
  en('ready', '(?:ready|available|pick(?:ed)?[\\s-]?up|collect(?:ed|ion)?)(?: for (?:pick[\\s-]?up|collection))?(?: (?:is|are|be))? (?:in|after) T(?: from now)?'),

  // Not back, not moving: here the "not" is the report.
  en('filler', `(?:still )?(?:${not}|hasn't|has not) (?:been )?(?:fixed|repaired|cleared|reopened)(?: yet)?|still(?! (?:ok|okay|fine|good|running|moving|working))`),
  zh('filler', '(?:還沒|尚未|還未|仍未|還沒有)(?:修好|修復|排除|恢復|通車|解除|開放)|還在(?:修|等)'),
  en('allDay', `${not} (?:(?:be|going to be|going to) )?(?:(?:coming|getting|come|get|making it|make it) )?(?:back|returning|return|available)(?: to (?:work|the road))?(?: in service)?(?: (?:for|until))? (?:today|tonight|at all|D)|(?:unavailable|off the road|out of service|out of action) (?:for )?(?:today|D)|(?:can't|cannot|won't) be (?:fixed|repaired) (?:today|tonight)|(?:can't|cannot|won't) (?:use|drive|send) (?:it|V)(?: any ?more)? (?:today|D)`),
  zh('allDay', `(?:今天|今日|D)(?:都|內|就|已經|確定|應該|是|沒有?辦法){0,3} ${cantGo}了?|(?:今天|今日)就?(?:別|不要)再?(?:算|排|用)(?:它|他|這台)?了?`),
  en('gone', `${not} (?:(?:be|going to be|going to) )?(?:(?:coming|getting|come|get|making it|make it) )?(?:back|returning|return|available)|(?:out|gone|down|done|finished)(?: for)? (?:today|D)`),
  zh('gone', '回不來|不會?回來|修不好'),
  en('breakdown', `${cannot} (?:even )?(?:start(?! (?:late|until|before))|move|run(?! (?:late|behind))|drive|turn over|budge|continue|go anywhere)|(?:not|isn't|no longer) (?:moving|starting(?! (?:until|late|before))|running(?! (?:late|behind))|drivable|driveable|roadworthy|operational|working|going anywhere)`),
  zh('breakdown', `${cantGo}|(?:不能|無法|沒辦法|沒法)(?:動|發動)|動不了|發不動|發動不了|開不動|開不了|跑不動|走不動|不動了`),

  // Already dealt with.
  en('over', "no longer (?:late|delayed|closed|blocked|broken(?: down)?|stuck|down)|(?:back (?:on the road|in service|to normal|up|running|out|open)|(?:running|moving|working|rolling|driving|open) (?:again|fine|now|normally)|up and running)(?: again)?|fixed|repaired|resolved|reopened|re-opened|cleared|sorted(?: out)?|solved|caught up|made up (?:the )?time|made it|all good|all clear|good now|good to go|fine|ok|okay|under control|false alarm|never[\\s-]?mind|cancel(?:l?ed)?|on time|on schedule|(?:it's|it is|is|now|again) on (?:its|the|her|his) (?:way|road)|back"),
  [`over`, /(?<=[,.;!][\s·]*)(?:now[\s·]+)?on[\s·]+(?:its|the|her|his)[\s·]+(?:way|road(?![\s·]+to))\b/gu],
  zh('over', '(?:已經?|都|剛|全)*(?:修好|修復|排除|解除|恢復(?:正常|通車|行駛|通行)?|通車|重新開放|開放|解決|處理好|處理完|搞定|趕上|追上|正常|修理好)(?:了)?|沒事了?|(?<![很太])好了|(?<!不)(?:可以|能)(?:正常)?(?:開|動|跑|出車|上路|行駛|走|通行|發動)了?|(?:已經?|又|重新|現在)(?:在路上|上路|出發)了?|虛驚一場|取消|準時|不用了'),

  // Reasons to doubt that it is happening now.
  en('otherDay', 'yesterday|tomorrow|last (?:night|week|month|time)|next (?:week|month|time)|(?:on )?(?:mon|tues|wednes|thurs|fri|satur|sun)days?|the other day|(?:\\w+ )?(?:days?|weeks?) ago|tonight'),
  zh('otherDay', '大?前天|昨天|昨晚|昨日|明天|明日|明早|後天|隔天|上週|上星期|上禮拜|下週|下星期|下禮拜|上個月|下個月|(?:週|星期|禮拜)[一二三四五六日天]|今晚|晚上'),
  en('hypothetical', 'if|unless|in case|suppose|supposing|assuming|imagine|whenever|once|when|would|in the event|hypothetically|this is a (?:test|drill)|test|testing|drill|exercise|simulation|example|for example|pretend'),
  zh('hypothetical', '如果|若是|若|假如|假設|萬一|要是|倘若|的話|一旦|除非|以防|快要|差點|險些|演練|演習|測試|練習|舉例|比如|例如|模擬|假裝'),
  en('came', '(?:more )?than (?:we )?(?:expected|planned|usual|normal|forecast)(?: for)?'),
  en('filler', '(?:i |we )?can confirm(?: that)?'),
  en('planned', 'scheduled|planned|maintenance|inspection|servicing|(?:in )?for (?:a )?service|service appointment|oil change|tune[\\s-]?up|due (?:for|in)|check[\\s-]?up|booked|appointment|(?:about|going|plans?|planning|supposed) to(?! be)|upcoming|routine'),
  zh('planned', '定期|保養|定檢|檢修|檢查|驗車|排定|預定|預約|安排|計畫|計劃|即將|將要|打算|準備|稍後要|等一下要|待會要'),
  zh('planned', `(?:要|會)(?=(?:再|又)?${failing})`),
  zh('question', '\\?+|嗎|是否|有沒有|有無|是不是|會不會|要不要|能不能|可不可以|怎麼|什麼|為何|哪|幾點|多久|多少|誰|呢'),
  [`question`, /(?<=^|[.!;,][\s·]*)(?:is|are|was|were|did|does|do(?! not)|has|have(?! M)|can(?![\s·]+be\b)|could|would|will|should|what|which|who|where|why|how|any)\b/gu],
  en('question', 'whether|any chance|wondering'),
  en('request', "(?:please |can you |could you |let's )?(?:check|confirm|verify|call|send|tell|ask|notify|remind|make sure|look into)|let (?:me|us) know|can you|could you|we need|i need"),
  zh('request', '幫我|幫忙|麻煩|確認|查一?下?|通知|派|聯絡|打電話|叫(?!了?拖)|告訴|請(?!注意|知悉|留意)'),
  en('hearsay', "(?:i|we)(?: just)? (?:heard|hear)(?: (?:that|from))?|heard|apparently|supposedly|allegedly|reportedly|rumou?rs?(?: has it)?|word is|\\w+ (?:says|said|thinks|told (?:me|us)|reckons|claims|mentioned|texted|called|reports|reported)(?: that)?"),
  zh('hearsay', '聽說|據說|聽[^,。;VST]{1,4}說|(?:有人|別人|客人|志工|民眾|同事|對方|老闆|朋友|路人|他們?|她)(?:剛剛|剛才|剛)?(?:說|講|表示|告訴我|提到|傳|覺得)|傳言|謠傳|說是'),
  [`past`, /\b(?:was|were)\b(?![\s·]+(?:in[\s·]+an?|hit|rear|donated|towed|just[\s·]+donated))/gu],
  [`past`, /\bhad\b(?![\s·]+(?:an?|to)\b)/gu],
  en('past', 'used to|earlier|previously|this morning|originally|had been|before'),
  zh('past', '早上|上午|稍早|之前|先前|原本|本來|曾經|曾|當時|那時'),
  en('part', "(?:radio|stereo|speakers?|a/?c|air con(?:ditioning|ditioner)?|heater|heating|(?:back |rear |side |sliding |cargo |passenger )?doors?|windows?|windshield|windscreen|(?:rear[\\s-]?view |side |wing )?mirrors?|wipers?|(?:brake |head |tail |fog |turn |warning |dashboard |dash |interior |engine |check engine |signal )?lights?|headlights?|taillights?|gps|sat[\\s-]?nav|navigation|phone|tablet|scanner|app|fridge|freezer|cooler|refrigeration(?: unit)?|cooling(?: unit| system)?|thermometer|(?:lift|tail)[\\s-]?gate|ramp|horn|seat[\\s-]?belt|seats?|camera|dash[\\s-]?cam|printer|clock|lock|keys?|trolley|cart|charger|bumper)(?: (?:of|in|on)(?= (?:the )?V))?"),
  zh('part', '收音機|音響|喇叭|冷氣|空調|暖氣|車門|後門|側門|門把|車窗|玻璃|後照鏡|後視鏡|雨刷|車燈|大燈|尾燈|頭燈|煞車燈|警示燈|方向燈|燈|導航|衛星導航|手機|平板|電話|冰箱|冷藏(?:設備|櫃|系統|功能)|冷凍(?:設備|櫃|機|系統)|製冷|溫度計|升降尾門|尾門|升降機|座椅|安全帶|行車記錄器|記錄器|監視器|螢幕|印表機|鑰匙|推車|充電線|保險桿|時鐘'),

  // What happened.
  en('delay', '(?:running )?T behind(?: schedule)?|running T late|traffic is (?:(?:very|really|so) )?(?:bad|heavy|slow|terrible|awful)'),
  en('delay', '(?:(?:stuck|caught|held up|sitting) in )?(?:(?:heavy|bad|slow|terrible|awful) )?(?:rush hour )?traffic(?: jam)?|stuck in a (?:traffic )?jam|held up|(?:running )?(?:late|behind schedule)|running behind|delayed|delays?|behind(?! (?:the|a|an|V))'),
  zh('delay', '遲到|延誤|延遲|誤點|晚到|塞車|堵車|被?(?:卡|堵|塞|困)在(?:路上|車陣(?:中|裡)?)?|耽擱|耽誤|晚點'),
  en('delay', "(?:got |is |was |been )?(?:stuck|caught|held up|trapped) (?:behind|at|by|in) (?=(?:a |an |the )?(?:accident|crash|parade|train|level crossing|school bus|funeral|marathon|protest|construction|road[\\s-]?works?|snow))"),
  en('cause', '(?:an |a |the )?(?:accident|crash) (?:up )?ahead'),
  zh('cause', '(?:前面|前方|路上)(?:有|發生)?(?:事故|車禍|意外)(?:回堵)?|回堵'),
  en('breakdown', `(?:(?:(?:was |were )?(?:involved )?in )?(?:an? )?(?:bad |small |minor |traffic |car |little )?(?:accident|crash|collision)|(?:was |been |got )?(?:rear-?ended|towed)|broke(?:n)?(?: |-)down|breaks down|break-?down|broken|broke|died|dead|conked out|gave (?:out|up)|gave up the ghost|packed (?:it )?(?:in|up)|kaput|(?:is|are|'s) toast|busted|bust|knackered|totall?ed|wrecked|disabled|immobili[sz]ed|undrive?able|inoperable|out of (?:service|action|commission|order)|off the road|stalled|stranded|overheat(?:ed|ing)|seized(?: up)?|failed|failure|blew(?: (?:a|out|up))?|blown|puncture[d]?|blowout|crashed|(?:caught|on) fire|flat (?:tyre|tire|battery)|quit|(?:got|has|had|have|with|a) (?:a )?flat|(?:is|'s|went|has gone|are) down(?! (?:to|by|the|a|an)))`),
  zh('breakdown', '故障|拋錨|壞(?:掉|在(?:半路上?|路上|路邊)|了)+|掛(?:掉|點|了)+|死在(?:半路上?|路上|路邊|路中間)了?|死火|熄火|趴窩|爆胎|破胎|輪胎(?:破|爆|沒氣|漏氣)了?|沒電|出?(?:了|個)?(?:小)?車禍|出(?:了)?(?:事故|意外)|撞車|被?追撞|被撞|擦撞|撞壞|報廢|停擺|罷工|死掉|死了|陣亡|冒煙|起火|過熱|被拖走'),
  en('breakdown', `(?:the |its )?${driving}(?: (?:of|in|on) (?:the )?V)?(?: (?:is|are|has|have|'s))? (?:gone|shot|done|finished|fried|cooked)`),
  en('engine', `(?:the |its |a |blown )?${driving}(?: (?:of|in|on)(?= (?:the )?V))?`),
  zh('engine', '引擎|電瓶|電池|變速箱|煞車|離合器|水箱|發電機|輪胎|傳動軸'),
  en('tow', "(?:needs?|waiting (?:for|on)|getting|called|requested|sent) (?:for )?(?:a |the )?(?:tow(?:ing)?(?: truck)?|mechanic|roadside assistance|help)|(?:(?:a |the )?(?:tow(?: truck)?|mechanic|help)) (?:is |has been |was )?(?:coming|on (?:its|the|her|his) way|called|sent)"),
  en('repair', "needs? repairs?|being (?:towed|repaired|fixed)|(?:needs|has) to be (?:towed|fixed|repaired)|in the (?:shop|garage)|at the (?:garage|shop)|won't be fixed soon"),
  zh('repair', '(?:在|正在)?(?:維修|修理|搶修|修)中?(?!了)|送修|進廠|待修|拖(?:回去|回來|走|回|去)修?了?|換輪?胎'),
  zh('tow', '等(?:待)?(?:救援|技師|師傅|拖吊?車?)|(?:已經?)?(?:叫|派|找)了?(?:拖吊?車?|技師|師傅)(?:來|過去)?|拖吊中?|需要拖吊?|被拖吊'),
  en('nowAt', "now (?:at|in|outside) S|V (?:is |'s )(?:now )?(?:here|there)|(?:is|are|'s) (?:now )?there"),
  zh('other', '給(?!我們)|V (?:旁邊?|附近|隔壁|後面|前面|後方|前方|對面)'),
  en('place', '(?:(?:near|at|in|into|outside|by|around|on the (?:way|road) to|on route to|en route to|to|for) )(?:the )?(?:S|depot)|(?:on|at|by|along) (?:the )?(?:side of the (?:road|highway)|roadside|road|highway|street|shoulder|motorway)|on (?:its|the|her|his|their) way|en route|on route|in the middle of (?:the|its) (?:route|run|shift)|mid-?(?:route|run)|this end|(?:left|leaving) (?:the )?depot|(?:by|near|at|outside) (?:the |a )?(?:gas station|petrol station|bridge|tunnel|corner|intersection|traffic lights|exit|parking lot|car park)|(?:the )?police|(?:the )?(?:city|fire crews?)(?= (?:has |have )?(?:closed|blocked|shut|K))'),
  zh('place', '(?:在|於|通往|前往|往|去|到)? S (?:的)?(?:附近|門口|前面|前方|前|外面|旁邊?|這邊|那邊|那站|這站)?|(?:在)?(?:高架橋|橋|隧道|交流道|匝道|加油站|巷子|十字路口)(?:上|裡|口|下|附近|旁邊?)?|半路上?|路上|途中|路邊|國道上?|高速公路上?|門口|外面|現場|警察|警方'),
  en('closed', 'no (?:way through|access|through traffic)(?: to)?'),
  en('closed', '(?:is |are |has been |been )?(?:closed(?: off)?|blocked(?: off)?|shut(?: down)?|impassable|flooded|barricaded)|closes|closure|road[\\s-]?block'),
  zh('closed', '封(?:閉|鎖|住|掉|起來)?(?:了)?|不通|中斷|禁止通行|無法通行|不能(?:走|通行|過)|關閉'),
  en('road', '(?:the )?(?:access |main |only )?(?:roads?|streets?)(?: (?:access|closure|closed|blocked))?'),
  zh('road', '道路|馬路|路段|路口|路|街道?'),
  en('surge', `(?:more|extra|additional) ${people}|surge|busier(?: than (?:expected|usual))?`),
  zh('surge', '(?:人|人數|人潮)(?:變|突然|又|更|臨時)*多(?:了|很多|起來|出來)?|(?:又|臨時|突然|再|額外)?(?:多|增加|新增|追加|加)(?:了|出|來|出來)* P|超出預期|超過預期|暴增|爆滿|湧入|來了?(?:很|好)多人|來了?一?(?:團|群|批)(?:遊客|客人|學生|人)?'),
  zh('extraMeals', '(?:又|還|再|額外)?(?:多|增加|新增|追加)(?:了|出|來|出來)* M'),
  zh('surge', '多了|增加了?|多出|人數'),
  en('fewer', 'fewer|less|P (?:have |has )?left|left (?=P)|gone home'),
  zh('fewer', '少了?|減少了?|離開了?|走了'),
  en('donation', '(?:has |have |was |were |been |just |is |are )*donat(?:ed|es?|ing|ions?)(?: of)?(?: (?:from|by))?|(?:giving|gives|gave|offering|offers?|offered|brought|bringing|dropped off|dropping off)(?: us)?(?= M)'),
  zh('donation', '捐(?:贈|助|獻|出來|來|出|了|餐)*(?![款錢血])|贈送|送來了?(?= M)|善心'),
  en('total', '(?:in |a )?total(?: of)?|altogether|in all|(?:all )?together|from P to P'),
  zh('total', '(?:總共|一共|共|共有|合計|總數|總人數|現場(?:總共|一共)?有?|(?:目前|現在)(?:總共|一共)?有|達到|增加到|增至|變成|變為|來了|有) P'),

  // Details that belong to one kind of report only.
  en('delivered', '(?:already|now) (?:here|at the depot)|just arrived|(?:here|on site|on hand) (?:right )?(?:now|already)'),
  en('came', `(?:showed up|turned up|came(?: in)?|arrived|have come|are here|waiting(?: in line)?|in line|lined up|joined|signed up|coming|getting|gets|showing up)|walked in(?:to)?|${people}`),
  en('cause', '(?:a |an |the )?(?:water main(?: (?:burst|break|broke))?|burst (?:water )?(?:pipe|main)|fallen tree|tree (?:is )?(?:down|fell)|flood(?:ing)?|parade|festival|marathon|street party|protest|construction|road[\\s-]?works?|(?:train|level|railway) crossing|train|school bus|snow|storm|concert)'),
  zh('cause', '水管(?:爆裂|破裂|爆了|破了)|樹倒了?|倒了?樹|淹水|積水|火災|辦?(?:遊行|活動|園遊會|廟會)|馬拉松|抗議|施工|平交道|下雪|大雨|節慶|演唱會|球賽'),
  zh('came', '比(?:平常|預期|平時|預計)|來(?:用餐|吃飯|排隊|領餐)|排隊|用餐|需求|吃飯'),
  en('readyNow', '(?:(?:(?:can )?be )?(?:ready|available|picked up|collected|pick[\\s-]?up|collect(?:able)?)(?: for (?:pick[\\s-]?up|collection))? )(?:right )?(?:now|immediately|already|right away|straight away)|come (?:and )?(?:get|pick up|collect) (?:them|it) now|(?:now|immediately|already) (?:ready|available)'),
  [`readyNow`, /\b(?:right[\s·]+now|now|immediately)\b(?=[\s·]*(?:$|[,.;]))/gu],
  zh('readyNow', '(?:現在|馬上|立刻|立即|隨時)(?:就)?(?:可以?|能)?(?:來|去|過去)?(?:取餐|可取|取|拿|領|到|送到|使用)|(?:現在|馬上|立刻|立即)(?=$|[,。;])'),
  zh('delivered', '(?:已經?|剛剛?|都)?(?:到貨|送到|送達|抵達|備妥|到)了|(?:已經?|剛剛?)(?:到貨|送到|送達|抵達|備妥|到)|現貨'),
  en('pickup', '(?:ready|available)(?: for (?:pick[\\s-]?up|collection))?|pick[\\s-]?up|to collect'),
  zh('pickup', '(?:可以?|能)(?:來|去|過去)?(?:取餐|取|拿|領)|取餐|備妥'),
  en('other', '(?:to|for) (?:a |an |the |our |local |nearby )*(?:restaurant|bakery|church|school|supermarket|hotel|company|cafe|kitchen|temple|mosque|shelter)'),
  en('donor', '(?:from |by )?(?:a |an |the |our |local |nearby )*(?:restaurant|bakery|church|school|caterer|catering company|supermarket|grocery(?: store)?|store|hotel|company|cafe|café|kitchen|temple|mosque|donor)'),
  en('donor', '(?:(?:wedding|party|event|banquet|conference|catering) )?leftovers?'),
  zh('donor', '(?:婚宴|宴會|尾牙|活動|會議)?(?:剩下的?|剩餘的?)|餐廳|麵包店|教會|學校|超市|飯店|公司|店家|早餐店|自助餐店?|便當店|廠商|企業|廟方|(?:善心)?人士'),
  en('arrived', 'arriv(?:e|es|ing)'),
  zh('arrived', '(?:才)?(?:從)?(?:倉庫|總部)?出發'),
  zh('arrived', '(?:才|會)*(?:到達|抵達|到站|到)'),

  // Where it happened, and words that carry nothing.
  [`length`, /(?<=K[\s·,:;.!VSDK–—-]*(?:(?:for|by|of|the|next|another|lasting|at)[\s·,:]+)*)T(?![\s·]*後)/gu],
  [`length`, /T(?=[\s·,-]*K)/gu],

  en('denial', "not|never|no|none|nobody|neither|nor|without|cannot|n't|\\w+n't"),
  zh('denial', '並?沒有?(?!油)|並?未|並非|不是|不會|不用|不必|無需|無|別|非|不'),

  en('filler', '(?:hi|hello|hey|good morning)(?: (?:there|all|team|everyone|everybody|folks|dispatch))?|(?:status )?(?:update|report|news|alert|urgent|fyi|heads up)(?=[\\s·]*[:,!.-])|^(?:reporting|report)(?: that)?'),
  zh('filler', '(?:回報|通報|報告|更新|緊急|注意)(?=[\\s·]*[:,!。])|^(?:回報|通報|報告)|給我們'),
  // Things a van carries, or another van. "The meals in van 2 went bad" is not a broken van.
  en('cargo', 'meals?|delivery|deliveries'),
  zh('cargo', '餐點?|貨物?|冷藏|冷凍|人'),
  en('vehicle', '(?:vans?|trucks?|vehicles?|reefers?)'),
  zh('vehicle', '車子?'),
  en('need', 'needs?'),
  zh('need', '需要?'),
  en('filler', "on (?:me|us|him|her)|a|an|the|is|are|am|be|been|being|has|have|had|got|it|its|it's|'s|'re|'ve|'ll|they|they're|he|he's|she|she's|we|we're|we've|i|i'm|there|there's|there're|here|this|that|these|and|so|but|then|please note|thanks|thank you|fyi|heads up|just|now|right now|currently|at the moment|at the|to|for|of|on|in|with|at|by|our|my|today|again|really|exactly|very|completely|totally|suddenly|unfortunately|oh|uh|um|so far|(?:problems?|trouble|issues?) with|it'll|that'll|he'll|she'll|they'll|expect(?:s|ing)?|(?:is|are) expected|will|will be|going to be|gonna be|because|due to|because of|as of now"),
  zh('filler', '了|的|地|在|是|有|要|會|得|就|又|也|還|都|再|被|從|跟|和|與|及|這|那|我們?|你們?|您|它們?|啊|啦|喔|哦|耶|囉|唷|欸|嗨|哈囉|你好|您好|大家好?|各位好?|早安|午安|早上好|謝謝|感謝|請注意|請知悉|請留意|一批|發生了?|目前|現在|今天|今日|剛剛|剛才|剛|突然|忽然|臨時|因為|由於|原因|所以|而且|然後|並且|而|但是?|結果|整個|完全|真的|那邊|這邊|這裡|那裡|已經?|預計|預期|左右|輛|台|部|因|才|之後|後|路上|一[輛台部]|個|位'),
]

const kinds = new Set<Tag>(['breakdown', 'delay', 'closed', 'gone', 'allDay'])

/** "A tow truck is coming, 40 minutes": the time belongs to the truck, so these keep it apart from the breakdown. */
const walls = new Set<Tag>(['tow', 'other', 'elapsed'])

/** Applies the phrases in order. What no phrase explains ends up in `unread`. */
export function explain(text: string, items: Item[]) {
  const tags = new Set<Tag>()
  const roles: (Tag | undefined)[] = items.map(() => undefined)
  const marks = [...text.matchAll(/[VSTDCPM]/gu)].map(match => match.index)
  let rest = text
  for (const [tag, pattern] of rules) {
    rest = rest.replace(pattern, (match: string, ...details) => {
      const at = details.find(detail => typeof detail === 'number') as number
      if (!match) return match
      tags.add(tag)
      marks.forEach((mark, index) => { if (mark >= at && mark < at + match.length && !/[·×]/u.test(rest[mark])) roles[index] ??= tag })
      return walls.has(tag) ? '×'.repeat(match.length) : (kinds.has(tag) ? 'K' : '·').padEnd(match.length, '·')
    })
  }
  const unread = rest.replace(/[A-Z]/gu, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*|[^\s·×.,;:!'"“”()「」『』…。、~–—\-\p{L}\p{N}]+/gu) ?? []
  return { tags, roles, unread, rest }
}
