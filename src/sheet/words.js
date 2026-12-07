// English word list (roughly most common first) and a small thesaurus for Review → Spelling / Thesaurus.
// Loaded on demand. Inflected forms (plurals, -ed, -ing, -ly, …) are understood by isKnown() in review.js.

const COMMON = `the of and to a in is it you that he was for on are with as i his they be at one have this from or had by
not word but what some we can out other were all there when up use your how said an each she which do their time if
will way about many then them write would like so these her long make thing see him two has look more day could go
come did number sound no most people my over know water than call first who may down side been now find any new work
part take get place made live where after back little only round man year came show every good me give our under name
very through just form sentence great think say help low line differ turn cause much mean before move right boy old too
same tell does set three want air well also play small end put home read hand port large spell add even land here must
big high such follow act why ask men change went light kind off need house picture try us again animal point mother
world near build self earth father head stand own page should country found answer school grow study still learn plant
cover food sun four between state keep eye never last let thought city tree cross farm hard start might story saw far
sea draw left late run don't while press close night real life few north open seem together next white children begin
got walk example ease paper group always music those both mark often letter until mile river car feet care second book
carry took science eat room friend began idea fish mountain stop once base hear horse cut sure watch color face wood
main enough plain girl usual young ready above ever red list though feel talk bird soon body dog family direct pose
leave song measure door product black short numeral class wind question happen complete ship area half rock order fire
south problem piece told knew pass since top whole king space heard best hour better true during hundred five remember
step early hold west ground interest reach fast verb sing listen six table travel less morning ten simple several vowel
toward war lay against pattern slow center love person money serve appear road map rain rule govern pull cold notice
voice unit power town fine certain fly fall lead cry dark machine note wait plan figure star box noun field rest correct
able pound done beauty drive stood contain front teach week final gave green oh quick develop ocean warm free minute
strong special mind behind clear tail produce fact street inch multiply nothing course stay wheel full force blue object
decide surface deep moon island foot system busy test record boat common gold possible plane stead dry wonder laugh
thousand ago ran check game shape equate hot miss brought heat snow tire bring yes distant fill east paint language among
grand ball yet wave drop heart am present heavy dance engine position arm wide sail material size vary settle speak
weight general ice matter circle pair include divide syllable felt perhaps pick sudden count square reason length
represent art subject region energy hunt probable bed brother egg ride cell believe fraction forest sit race window store
summer train sleep prove lone leg exercise wall catch mount wish sky board joy winter sat written wild instrument kept
glass grass cow job edge sign visit past soft fun bright gas weather month million bear finish happy hope flower clothe
strange gone jump baby eight village meet root buy raise solve metal whether push seven paragraph third shall held hair
describe cook floor either result burn hill safe cat century consider type law bit coast copy phrase silent tall sand
soil roll temperature finger industry value fight lie beat excite natural view sense ear else quite broke case middle
kill son lake moment scale loud spring observe child straight consonant nation dictionary milk speed method organ pay age
section dress cloud surprise quiet stone tiny climb cool design poor lot experiment bottom key iron single stick flat
twenty skin smile crease hole trade melody trip office receive row mouth exact symbol die least trouble shout except wrote
seed tone join suggest clean break lady yard rise bad blow oil blood touch grew cent mix team wire cost lost brown wear
garden equal sent choose fell fit flow fair bank collect save control decimal gentle woman captain practice separate
difficult doctor please protect noon whose locate ring character insect caught period indicate radio spoke atom human
history effect electric expect crop modern element hit student corner party supply bone rail imagine provide agree thus
capital won't chair danger fruit rich thick soldier process operate guess necessary sharp wing create neighbor wash bat
rather crowd corn compare poem string bell depend meat rub tube famous dollar stream fear sight thin triangle planet hurry
chief colony clock mine tie enter major fresh search send yellow gun allow print dead spot desert suit current lift rose
continue block chart hat sell success company subtract event particular deal swim term opposite wife shoe shoulder spread
arrange camp invent cotton born determine quart nine truck noise level chance gather shop stretch throw shine property
column molecule select wrong gray repeat require broad prepare salt nose plural anger claim continent oxygen sugar death
pretty skill women season solution magnet silver thank branch match suffix especially fig afraid huge sister steel discuss
forward similar guide experience score apple bought led pitch coat mass card band rope slip win dream evening condition
feed tool total basic smell valley nor double seat arrive master track parent shore division sheet substance favor connect
post spend chord fat glad original share station dad bread charge proper bar offer segment slave duck instant market
degree populate chick dear enemy reply drink occur support speech nature range steam motion path liquid log meant quotient
teeth shell neck
a about above across act action activity actually add address administration admit adult affect after again against
age agency agent ago agree agreement ahead air all allow almost alone along already also although always among amount
analysis analyst analyze and animal another answer any anyone anything appear apply approach approve april area argue
arm around arrive art article artist as ask assume at attack attention attorney audience august author authority
available avoid away baby back bad bag ball bank bar base be beat beautiful because become bed before begin behavior
behind believe benefit best better between beyond big bill billion bit black blood blue board body book born both box
boy break bring brother budget build building business but buy by call camera campaign can cancer candidate capital car
card care career carry case catch cause cell center central century certain certainly chair challenge chance change
character charge check child choice choose church citizen city civil claim class clear clearly close coach cold collection
college color come commercial common community company compare computer concern condition conference congress consider
consumer contain continue control cost could country couple course court cover create crime cultural culture cup current
customer cut dark data daughter day dead deal death debate december decade decide decision deep defense degree democrat
democratic describe design despite detail determine develop development die difference different difficult dinner
direction director discover discuss discussion disease do doctor dog door down draw dream drive drop drug during each
early east easy eat economic economy edge education effect effort eight either election else employee end energy enjoy
enough enter entire environment environmental especially establish even evening event ever every everybody everyone
everything evidence exactly example executive exist expect experience expert explain eye face fact factor fail fall
family far fast father fear february federal feel feeling few field fight figure fill film final finally financial find
fine finger finish fire firm first fish five floor fly focus follow food foot for force foreign forget form former
forward four free friend friday from front full fund future game garden gas general generation get girl give glass go
goal good government great green ground group grow growth guess gun guy hair half hand hang happen happy hard have he
head health hear heart heat heavy help her here herself high him himself his history hit hold home hope hospital hot
hotel hour house how however huge human hundred husband idea identify if image imagine impact important improve in
include including increase indeed indicate individual industry information inside instead institution interest
interesting international interview into investment involve issue it item its itself january job join july june just keep
key kid kill kind kitchen know knowledge land language large last late later laugh law lawyer lay lead leader learn least
leave left leg legal less let letter level lie life light like likely line list listen little live local long look lose
loss lot love low machine magazine main maintain major majority make man manage management manager many march market
marriage material matter may maybe me mean measure media medical meet meeting member memory mention message method
middle might military million mind minute miss mission model modern moment monday money month more morning most mother
mouth move movement movie mr mrs much music must my myself name nation national natural nature near nearly necessary
need network never new news newspaper next nice night no none nor north not note nothing notice november now n't number
occur october of off offer office officer official often oh oil ok old on once one only onto open operation opportunity
option or order organization other others our out outside over own owner page pain painting paper parent part participant
particular particularly partner party pass past patient pattern pay peace people per perform performance perhaps period
person personal phone physical pick picture piece place plan plant play player pm point police policy political politics
poor popular population position positive possible power practice prepare present president pressure pretty prevent
price private probably problem process produce product production professional professor program project property
protect prove provide public pull purpose push put quality question quickly quite race radio raise range rate rather
reach read ready real reality realize really reason receive recent recently recognize record red reduce reflect region
relate relationship religious remain remember remove report represent republican require research resource respond
response responsibility rest result return reveal rich right rise risk road rock role room rule run safe same saturday
save say scene school science scientist score sea season seat second section security see seek seem sell send senior
sense september series serious serve service set seven several sex sexual shake share she shoot short shot should
shoulder show side sign significant similar simple simply since sing single sister sit site situation six size skill skin
small smile so social society soldier some somebody someone something sometimes son song soon sort sound source south
southern space speak special specific speech spend sport spring staff stage stand standard star start state statement
station stay step still stock stop store story strategy street strong structure student study stuff style subject
success successful such suddenly suffer suggest summer sunday support sure surface system table take talk task tax teach
teacher team technology television tell ten tend term test than thank that the their them themselves then theory there
these they thing think third this those though thought thousand threat three through throughout throw thursday thus
time to today together tonight too top total tough toward town trade traditional training travel treat treatment tree
trial trip trouble true truth try tuesday turn tv two type under understand unit until up upon us use usually value
various very victim view violence visit voice vote wait walk wall want war watch water way we weapon wear wednesday week
weight well west western what whatever when where whether which while white who whole whom whose why wide wife will win
wind window wish with within without woman wonder word work worker world worry would write writer wrong yard yeah year
yes yet you young your yourself
account accounts accounting accrual accrued acquisition actual adjustment admin advance advertising agenda aggregate
allocation amortization annual annually applicant application approval approved april archive asset assets assign
assigned assistant attachment attendance audit audited august average balance banking baseline batch benchmark billing
bonus booking branch brand breakdown budgeted calendar cancel cancelled capacity cash category channel checklist client
clients closing code commission compliance confirm confirmed consolidated contact contract contractor conversion
corporate cost costs coverage credit criteria currency daily dashboard database deadline debit default delivery
department deposit depreciation description detail discount distribution dividend document documents draft due earnings
email employee employer employment entry equity estimate estimated expense expenses export facility fee feedback file
filter finance fiscal forecast format freight fulfillment gross guideline headcount import income inventory invoice
invoices item items ledger lease liability license logistics manufacturer margin marketing maximum merchandise
milestone minimum monthly mortgage net online operating operations order orders outstanding overdue overhead overtime
paid payable payment payments payroll pending pension percent percentage performance pharmacy phase pipeline pivot
portfolio premium prescription pricing procedure procurement profit profitability projected projection promotion
purchase purchases quantity quarter quarterly quote rate ratio receipt receivable reconciliation refund registration
reimbursement remaining renewal rental report reporting request requests requirement retail revenue review reviewed
salary sale sales schedule scheduled segment shipment shipping sku spreadsheet status subscription subtotal summary
supplier suppliers survey target task tax template timeline timesheet total totals transaction transfer trend unpaid
update updated user users variance vendor vendors volume warehouse website weekly wholesale workbook worksheet yearly
yield inc ltd corp llc etc vs ok email emails online offline login logout website app apps software hardware internet
download upload sync backup admin dashboard workflow chart charts column columns row rows cell cells sheet sheets
formula formulas function functions macro filter sort table tables slicer
january february march april may june july august september october november december monday tuesday wednesday thursday
friday saturday sunday jan feb mar apr jun jul aug sep sept oct nov dec mon tue wed thu fri sat sun
north south east west northeast northwest southeast southwest america american europe european asia asian africa
african australia canada china india japan philippines manila london paris
mr mrs ms dr st jr sr i'm i've i'll i'd you're you've you'll they're they've we're we've it's that's there's what's
let's isn't aren't wasn't weren't hasn't haven't hadn't doesn't don't didn't won't wouldn't can't couldn't shouldn't
mustn't he's she's who's here's
able about absence absolute absolutely abstract academic accept acceptable access accident accompany according
accurate achieve achievement acid acknowledge acquire active actor actress acute adapt addition additional adequate
adjust administrative adopt advanced advantage adventure advice advise affair afford afternoon afterwards agricultural
aid aim aircraft airline airport alarm album alcohol alive alliance alright alter alternative amazing ambition amendment
analyse ancient angle angry announce announcement annoy anxiety anxious anybody anyway anywhere apart apartment apparent
apparently appeal appearance appetite appoint appointment appreciate appropriate architect architecture argument arise
armed army arrangement arrest arrival artificial aside aspect assess assessment assignment assist assistance associate
association assumption atmosphere attach attempt attend attitude attract attractive attribute auction automatic autumn
award aware awareness awful background badly balanced band barrier basically basis bath bathroom battery battle beach
bean bear bedroom beer beginning being belief belong below belt bend beneath bet bicycle bike bind biology birth birthday
bitter blame blank blind block blog boot border boring borrow boss bother bottle bound bowl brain brave breakfast breath
breathe brick bridge brief briefly brilliant broad broadcast brush bubble bucket bug burden bury bus butter button cabinet
cable cake calculate calculation calm campus cap capability capable captain capture carbon careful carefully carpet
cast castle casual cat catalog catalogue cattle ceiling celebrate celebration chain chairman champion championship
channel chapter characteristic charity chat cheap cheese chemical chest chicken chip chocolate cinema circumstance
cite citizen civilian clinic clinical clothes clothing clue coal coffee coin collapse colleague combination combine
comedy comfort comfortable command comment commit commitment committee communicate communication comparison
competition competitive competitor complain complaint complex complicated component comprehensive concentrate
concentration concept conclude conclusion concrete conduct confidence confident conflict confuse confusion connection
conscious consequence conservative considerable consideration consist consistent constant constantly constitute
construct construction consult consultant contemporary content contest context contribute contribution convention
conversation convert convince cook cookie cooperation cope core corporation correctly correspondent council counter
county courage creative creature crew crisis critic critical criticism criticize crowd crucial cruel cry cupboard
curious curriculum curtain curve custom cycle damage dance danger dangerous date dealer debt decline decorate decrease
dedicate defeat defend define definitely definition delay deliberately delicious delight deliver demand demonstrate
deny depart departure depend dependent deposit depression depth deputy derive desire desk desperate destroy
destruction detailed detect detective device devote diagram dialogue diet differ digital dimension dinner direct
directly dirty disability disabled disagree disappear disaster discipline discount discovery dish dismiss display
dispute distance distinct distinguish district disturb diverse divorce domestic dominant dominate donate double doubt
dozen dramatic drama dress drink driver drug dust duty eager earn ease easily economics economist edit edition editor
educate educational effective effectively efficiency efficient elderly elect electrical electricity electronic elegant
elsewhere embarrass emerge emergency emission emotion emotional emphasis emphasize empire employ empty enable
encounter encourage enemy engage engineer engineering enhance enormous ensure enterprise entertain entertainment
enthusiasm entrance environment episode equally equipment equivalent era error escape essay essential essentially
estate evaluate evaluation eventually evil evolution exam examination examine excellent exception excess exchange
excited excitement exciting exclude excuse exhibition existence existing exit expand expansion expectation expedition
expensive experiment explanation explore explosion expose exposure express expression extend extension extensive
extent external extra extraordinary extreme extremely fabric facility factory fair fairly faith fake familiar famous fan
fancy fantastic farmer fashion fault favour favourite favorite feature fee female fence festival fiction fifteen fifty
fighter file finding fit fitness fix flag flash flexible flight float flood flow fold folk following fool force forest
forever formal formula fortune forty foundation frame framework frequency frequent frequently fresh fridge friendly
friendship frighten frustrate fuel fully fun function fundamental funny furniture furthermore gain gallery gap gate gay
gender gene generally generate generous genetic gentleman genuine gift glad global golden golf goods govern grab grade
gradually graduate grain grand grandfather grandmother grant graphic grateful grave greatly grocery guarantee guard
guest guidance guilty habit hall handle hardly harm hate headline heal healthy hearing heaven height hell hello helpful
hence hero hesitate hidden hide highlight highly hire historian historic historical hobby holiday holy honest honour honor
hook horrible horror host household housing hunt hurt ideal identity ignore ill illegal illness illustrate imaginary
immediate immediately immigrant immune implement implication imply import impose impossible impress impression
impressive incident income incorporate incredible independence independent index infection influence inform
infrastructure initial initially initiative injury inner innocent innovation input inquiry insect insist inspect
inspection inspire install installation instance instruction insurance intelligence intelligent intend intense
intention interaction internal interpret interpretation intervention introduce introduction invest investigate
investigation investor invite involved island isolated jacket jail jeans jewelry joke journal journalist journey judge
judgment juice jump junior jury justice justify keen keyboard kick kilometre king kiss knee knife knock label labor
laboratory lack lady landscape lane laptop largely laser latest latter launch layer lazy leadership leading league lean
leather lecture legislation leisure lend length lesson liberal library licence lifestyle lifetime limit limited link lip
liquid literally literature living loan locate location lock logical lonely loose lord lovely lover lucky lunch luxury
mad mail mainly maintenance male mall manner manufacture manufacturing map margin mark marry mass massive master match
mate maximum meal meaning meanwhile measurement meat mechanism medicine medium membership mental menu mere merely mess
metal method middle mild military mineral minister ministry minor minority mirror mistake mix mixture mobile mode moral
moreover motor mount mouse multiple murder muscle museum musical musician mutual mystery naked narrow nation nearby
neat necessarily neck negative negotiate negotiation neighbour neighborhood nerve nervous neutral nevertheless nobody
noise normal normally notion novel nowhere nuclear numerous nurse nut obey objective obligation observation obtain
obvious obviously occasion occasionally occupation occupy odd offence offend offensive ongoing onion operate operator
opinion opponent oppose opposition organ organic organise organize origin originally otherwise outcome outdoor output
overall overcome overseas owe pace pack package pain paint pair palace panel parliament partly passage passenger
passion passport path patience pause peaceful peak pen penalty pencil pepper percentage perfect perfectly permanent
permission permit personality personally perspective persuade pet phenomenon philosophy photo photograph photographer
phrase physician piano pile pilot pink pipe pitch pity plastic plate platform pleasant pleased pleasure plenty plus pocket
poem poet poetry pole policeman polite pollution pool pop port portrait pose possess possession possibility possibly
pot potato potential pour poverty powerful practical praise pray prayer precisely predict prediction preference
pregnant preparation presence presentation preserve press presumably previous previously pride priest primarily primary
prime prince princess principal principle print prior priority prison prisoner privacy prize procedure proceed
producer profession profile programme progress promise promote prompt proof proper properly proportion proposal propose
prospect protection protein protest proud province provision psychological psychology pub publication publish publisher
pupil pure purple pursue puzzle qualification qualify quantity quarter queen quiet quit quote racial rail raw reaction
reader reading realistic reasonable recall receipt reception recession recipe recommend recommendation recover recovery
recruit reduction refer reference reform refuse regard regarding regardless register regret regular regularly
regulation reject relation relative relatively relax release relevant relief religion rely remarkable remind remote
rent repair replace replacement represent representative reputation request rescue reservation resident resign resist
resistance resolution resolve resort respect respectively restaurant restore restrict restriction retain retire
retirement revolution reward rhythm rice rid ride ring rival roof root rough route routine row royal rubbish rude ruin
rural rush sad safety sail salad salt sample sand satellite satisfaction satisfy sauce scale scared scheme scholar
scientific scope screen script sculpture seal secret secretary sector secure seed select selection sensitive sentence
separate sequence session settle settlement severe shadow shame shape sharp shelf shelter shift shine shirt shock shoe
shooting shopping shortly shout shut sick sight signal signature silence silly silver similarly sink sir skirt sleep
slice slide slight slightly slip smart smell smoke smooth snake soap soccer soft software soil solar solid solve
somewhat somewhere sophisticated sorry soul soup spare speaker species specifically spectacular speed spell spirit
spiritual split spokesman sponsor spot spread square stable stadium stair stake stamp steady steal steel stick stiff
stomach storm straight strange stranger stream strength stress stretch strict strike string strip stroke struggle stuck
studio stupid submit subsequent substantial succeed suck sudden sufficient sugar suggestion suicide suitable sum
super supermarket supply supporter suppose supreme surgery surprise surprised surprising surround surrounding
survival survive suspect suspend sweet swim swimming switch symbol sympathy talent tank tape taste tea tear technical
technique teenager telephone temperature temporary tennis tension terrible territory terror terrorist text theatre
theater theme therapy thick thin threaten throat ticket tie tight till tip tired title tobacco toe toilet tomato tomorrow
tone tongue tool tooth topic tour tourist towards tower toy track tradition traffic tragedy transform transition
translate translation transport transportation trap trend tribe trick troop truck truly trust tune tunnel twice twin
typical typically tyre ugly ultimate ultimately unable uncle unemployment unfortunately uniform union unique
universe university unknown unless unlike unlikely unusual upper upset urban urge urgent useful usual valley valuable
van variation variety vast vegetable vehicle venture version vertical veteran via video village virtual virus visible
vision visitor visual vital vitamin volunteer voter wage wake warm warn warning wash waste wave weak weakness wealth
wedding weekend weird welcome welfare wheel whenever whereas wherever whisper wildlife willing wine wing winner wire wise
witness wonderful wooden worldwide worried worth wound wrap yellow yesterday youth zone
`;

/** Thesaurus: headword → synonyms (each list is also searched backwards). */
export const THESAURUS = {
  good: ['fine', 'excellent', 'great', 'positive', 'satisfactory', 'sound', 'decent'],
  bad: ['poor', 'inferior', 'faulty', 'unsatisfactory', 'harmful', 'negative'],
  big: ['large', 'huge', 'sizable', 'substantial', 'major', 'considerable'],
  small: ['little', 'minor', 'modest', 'slight', 'compact', 'limited'],
  fast: ['quick', 'rapid', 'swift', 'speedy', 'prompt'],
  slow: ['gradual', 'unhurried', 'sluggish', 'delayed'],
  increase: ['rise', 'growth', 'gain', 'boost', 'expansion', 'climb'],
  decrease: ['decline', 'drop', 'fall', 'reduction', 'dip', 'cut'],
  important: ['significant', 'key', 'major', 'vital', 'essential', 'critical', 'crucial'],
  improve: ['enhance', 'upgrade', 'boost', 'refine', 'strengthen'],
  show: ['display', 'present', 'reveal', 'demonstrate', 'indicate'],
  make: ['create', 'produce', 'build', 'form', 'generate'],
  use: ['apply', 'employ', 'utilize', 'operate'],
  help: ['assist', 'support', 'aid', 'facilitate'],
  begin: ['start', 'commence', 'launch', 'initiate', 'open'],
  end: ['finish', 'close', 'conclude', 'complete', 'stop'],
  buy: ['purchase', 'acquire', 'obtain', 'procure'],
  sell: ['market', 'trade', 'retail', 'vend'],
  total: ['sum', 'whole', 'aggregate', 'overall', 'complete'],
  sales: ['revenue', 'turnover', 'income', 'takings'],
  profit: ['gain', 'earnings', 'return', 'income', 'surplus'],
  cost: ['price', 'expense', 'charge', 'outlay', 'fee'],
  customer: ['client', 'buyer', 'patron', 'consumer', 'shopper'],
  employee: ['worker', 'staff member', 'team member', 'personnel'],
  manager: ['supervisor', 'director', 'head', 'administrator', 'lead'],
  goal: ['target', 'aim', 'objective', 'purpose', 'plan'],
  plan: ['scheme', 'strategy', 'proposal', 'program', 'roadmap'],
  problem: ['issue', 'difficulty', 'challenge', 'trouble', 'snag'],
  result: ['outcome', 'effect', 'consequence', 'finding'],
  change: ['alter', 'modify', 'adjust', 'amend', 'revise'],
  check: ['verify', 'confirm', 'examine', 'inspect', 'review'],
  review: ['assessment', 'evaluation', 'analysis', 'audit', 'examination'],
  report: ['account', 'summary', 'statement', 'record', 'review'],
  summary: ['overview', 'outline', 'synopsis', 'digest', 'recap'],
  quick: ['fast', 'rapid', 'brief', 'swift', 'prompt'],
  easy: ['simple', 'straightforward', 'effortless', 'uncomplicated'],
  hard: ['difficult', 'tough', 'challenging', 'demanding'],
  new: ['recent', 'fresh', 'modern', 'latest', 'novel'],
  old: ['previous', 'former', 'earlier', 'outdated', 'aged'],
  high: ['tall', 'elevated', 'great', 'top', 'raised'],
  low: ['reduced', 'minimal', 'small', 'modest', 'depressed'],
  happy: ['pleased', 'glad', 'content', 'cheerful', 'delighted'],
  sad: ['unhappy', 'sorrowful', 'down', 'gloomy'],
  get: ['obtain', 'receive', 'acquire', 'gain', 'collect'],
  give: ['provide', 'supply', 'offer', 'grant', 'hand'],
  find: ['locate', 'discover', 'identify', 'detect'],
  keep: ['retain', 'hold', 'maintain', 'preserve', 'store'],
  need: ['require', 'want', 'demand', 'necessity'],
  try: ['attempt', 'test', 'trial', 'endeavor'],
  ask: ['request', 'query', 'inquire', 'question'],
  answer: ['reply', 'response', 'solution', 'respond'],
  idea: ['concept', 'notion', 'thought', 'proposal', 'suggestion'],
  job: ['position', 'role', 'task', 'post', 'duty'],
  work: ['labor', 'task', 'job', 'effort', 'operate'],
  team: ['group', 'crew', 'unit', 'squad', 'department'],
  company: ['business', 'firm', 'organization', 'enterprise', 'corporation'],
  money: ['funds', 'cash', 'capital', 'finances', 'currency'],
  price: ['cost', 'rate', 'charge', 'fee', 'amount'],
  amount: ['quantity', 'sum', 'total', 'volume', 'figure'],
  number: ['figure', 'count', 'total', 'quantity', 'digit'],
  part: ['portion', 'section', 'segment', 'piece', 'component'],
  whole: ['entire', 'complete', 'full', 'total'],
  main: ['primary', 'principal', 'chief', 'leading', 'key'],
  clear: ['obvious', 'plain', 'evident', 'transparent', 'distinct'],
  correct: ['accurate', 'right', 'exact', 'precise', 'fix'],
  wrong: ['incorrect', 'inaccurate', 'mistaken', 'false', 'erroneous'],
  error: ['mistake', 'fault', 'inaccuracy', 'slip', 'bug'],
  list: ['inventory', 'register', 'catalog', 'roster', 'index'],
  group: ['category', 'set', 'class', 'cluster', 'team'],
  data: ['information', 'figures', 'facts', 'statistics', 'records'],
  growth: ['increase', 'expansion', 'development', 'rise', 'progress'],
  trend: ['pattern', 'tendency', 'direction', 'movement', 'shift'],
  forecast: ['prediction', 'projection', 'estimate', 'outlook'],
  estimate: ['approximation', 'projection', 'assessment', 'guess', 'quote'],
  complete: ['finish', 'whole', 'finished', 'full', 'entire'],
  finish: ['complete', 'end', 'conclude', 'finalize'],
  late: ['overdue', 'delayed', 'tardy', 'behind'],
  early: ['ahead', 'beforehand', 'premature', 'initial'],
  approve: ['accept', 'authorize', 'endorse', 'sanction', 'confirm'],
  reject: ['decline', 'refuse', 'deny', 'turn down'],
  meeting: ['conference', 'session', 'gathering', 'discussion'],
  schedule: ['timetable', 'calendar', 'agenda', 'plan', 'program'],
  deadline: ['due date', 'cutoff', 'time limit', 'target date'],
  task: ['job', 'assignment', 'duty', 'activity', 'item'],
  project: ['initiative', 'undertaking', 'program', 'venture', 'plan'],
  risk: ['danger', 'hazard', 'threat', 'exposure', 'chance'],
  benefit: ['advantage', 'gain', 'value', 'perk', 'reward'],
  quality: ['standard', 'grade', 'caliber', 'excellence', 'value'],
  strong: ['powerful', 'robust', 'solid', 'firm', 'sturdy'],
  weak: ['feeble', 'fragile', 'poor', 'frail', 'soft'],
  great: ['excellent', 'outstanding', 'wonderful', 'superb', 'huge'],
  nice: ['pleasant', 'agreeable', 'lovely', 'kind', 'fine'],
  say: ['state', 'tell', 'mention', 'remark', 'declare'],
  tell: ['inform', 'advise', 'notify', 'say'],
  think: ['believe', 'consider', 'suppose', 'expect'],
  look: ['view', 'see', 'watch', 'examine', 'appearance'],
  move: ['shift', 'transfer', 'relocate', 'transport'],
  send: ['dispatch', 'mail', 'forward', 'deliver', 'ship'],
  pay: ['payment', 'wage', 'salary', 'settle', 'compensate'],
  sure: ['certain', 'confident', 'positive', 'definite'],
  often: ['frequently', 'regularly', 'commonly', 'repeatedly'],
  rarely: ['seldom', 'infrequently', 'occasionally'],
  usually: ['normally', 'generally', 'typically', 'commonly'],
  about: ['approximately', 'around', 'roughly', 'regarding'],
  enough: ['sufficient', 'adequate', 'ample'],
  many: ['numerous', 'several', 'various', 'countless'],
  few: ['several', 'some', 'a handful'],
  start: ['begin', 'launch', 'commence', 'open', 'initiate'],
  stop: ['halt', 'end', 'cease', 'pause', 'discontinue'],
  open: ['unlock', 'launch', 'accessible', 'available'],
  close: ['shut', 'end', 'near', 'finish'],
  free: ['complimentary', 'unpaid', 'available', 'open'],
  cheap: ['inexpensive', 'affordable', 'economical', 'low-cost'],
  expensive: ['costly', 'pricey', 'high-priced', 'dear'],
  simple: ['easy', 'plain', 'basic', 'straightforward'],
  difficult: ['hard', 'tough', 'challenging', 'complex'],
  update: ['revise', 'refresh', 'upgrade', 'modernize', 'amend'],
  create: ['make', 'build', 'produce', 'design', 'generate'],
  remove: ['delete', 'eliminate', 'take out', 'clear', 'erase'],
  add: ['include', 'insert', 'append', 'attach', 'sum'],
  include: ['contain', 'cover', 'incorporate', 'comprise'],
  provide: ['supply', 'give', 'offer', 'deliver', 'furnish'],
};

// Office and business words (and Philippine names, agencies and terms) the general list above doesn't have.
const BUSINESS = `stakeholder deliverable workflow onboarding offboarding payroll invoice invoicing receivable payable reimbursement accrual accrued
ledger subledger reconciliation reconcile audit auditor compliance governance procurement purchase requisition vendor supplier
inventory warehouse logistics shipment shipping courier dispatch fulfillment fulfilment delivery quotation proposal contract
addendum annex memorandum memo agenda minutes resolution bylaws policy procedure guideline checklist template spreadsheet
dashboard metric kpi okr roadmap milestone timeline schedule deadline backlog sprint scrum kanban standup retrospective
benchmark forecast budget budgeting expenditure overhead revenue turnover margin markup discount rebate surcharge tariff tax vat
withholding deduction allowance overtime bonus commission incentive payslip salary wage employee employer employment hiring
recruitment recruiter applicant candidate interview resume curriculum vitae appraisal evaluation performance training orientation
headcount manpower workforce staffing contractor freelancer consultant consultancy outsourcing subcontractor department division
branch subsidiary affiliate headquarters regional nationwide corporate enterprise startup stakeholder shareholder stockholder board
chairman chairperson president vice director manager supervisor coordinator officer administrator admin assistant secretary
treasurer accountant bookkeeper analyst specialist associate executive intern trainee customer client patient pharmacy pharmacist
prescription medication medicine dosage clinic hospital laboratory diagnostic healthcare wellness insurance claim premium policyholder
login logout signup username password email inbox webinar website webpage online offline download upload uploaded backup database
server cloud software hardware laptop desktop smartphone app apps internet intranet network wifi bandwidth cybersecurity encryption
authentication authorization workspace folder folders subfolder attachment attachments filename spreadsheet pdf docx xlsx pptx csv
feedback followup follow-up handover hand-over turnaround escalation ticket helpdesk troubleshoot troubleshooting downtime uptime
analytics insight insights optimize optimise optimization prioritize prioritise collaborate collaboration teammate teammates
outlook realign alignment scalable scalability sustainability strategic strategy initiative initiatives leverage synergy holistic
proactive actionable bandwidth touchpoint omnichannel ecommerce e-commerce marketplace storefront checkout cart sku skus barcode
peso pesos centavo centavos php barangay municipality province provincial city manila makati pasig taguig quezon cebu davao iloilo
bacolod cagayan pampanga laguna cavite batangas bulacan rizal mindanao visayas luzon philippines philippine filipino filipina
bir sss philhealth pagibig pag-ibig tin dti sec lgu dole fda nbi nso psa ncr
q1 q2 q3 q4 fy ytd mtd eod eta faq asap fyi cc bcc rsvp ceo cfo coo cto hr it qa ui ux api`;

/** The dictionary as a Set, plus each word's rank (position in the list) for ordering suggestions. */
export function loadDictionary() {
  const words = `${COMMON}
${BUSINESS}`.split(/\s+/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const rank = new Map();
  words.forEach((w, i) => { if (!rank.has(w)) rank.set(w, i); });
  for (const [k, list] of Object.entries(THESAURUS)) for (const w of [k, ...list]) if (!w.includes(' ') && !rank.has(w)) rank.set(w, words.length + rank.size);
  return { dict: new Set(rank.keys()), rank };
}

/** Synonyms for a word: its own entry, plus headwords that list it. */
export function synonyms(word) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) return [];
  const own = THESAURUS[w] || [];
  const back = Object.entries(THESAURUS).filter(([, list]) => list.includes(w)).map(([k]) => k);
  return [...new Set([...own, ...back])].filter((x) => x !== w);
}
