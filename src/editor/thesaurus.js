/**
 * Offline built-in thesaurus for the document editor (Review -> Thesaurus).
 * Everything lives in this file: no network, no external dictionary service.
 *
 * Data format below: one headword per line, `headword|synonym, synonym, ...`.
 * It is parsed once at module load into DOC_THESAURUS (headword -> string[]).
 */

const DATA = `
go|proceed, travel, move, advance, depart, head, leave
come|arrive, approach, appear, reach, enter, turn up
take|grab, seize, accept, carry, obtain, receive, capture
see|notice, observe, view, spot, witness, understand, perceive
know|understand, recognize, realize, be aware of, comprehend, grasp
want|desire, wish, need, crave, long for, require
use|employ, utilize, apply, operate, exercise, consume
find|discover, locate, detect, uncover, come across, identify
give|provide, offer, present, donate, hand, supply, grant
tell|inform, say, notify, explain, advise, relate, report
work|labor, function, operate, toil, perform, run
call|phone, ring, contact, summon, name, label
try|attempt, endeavor, seek, strive, test, sample
ask|inquire, question, request, query, invite, demand
need|require, want, lack, demand, call for, depend on
feel|sense, experience, perceive, touch, believe, think
become|grow, turn, get, come to be, develop into, emerge as
leave|depart, exit, go, quit, abandon, withdraw, set off
put|place, set, position, lay, deposit, situate
mean|signify, indicate, imply, denote, suggest, intend
keep|retain, hold, maintain, preserve, save, store
let|allow, permit, enable, authorize, grant, approve
begin|start, commence, launch, initiate, open, embark on
seem|appear, look, sound, come across as, give the impression
help|assist, aid, support, serve, back, facilitate
talk|speak, chat, converse, discuss, communicate, say
turn|rotate, spin, twist, revolve, swing, pivot, become
show|display, demonstrate, reveal, present, exhibit, indicate
hear|listen, catch, perceive, learn, find out, discover
play|perform, compete, participate, frolic, act, engage in
run|sprint, dash, race, jog, manage, operate, flow
move|shift, transfer, relocate, budge, proceed, transport
like|enjoy, appreciate, admire, fancy, prefer, be fond of
live|reside, dwell, exist, inhabit, survive, stay
believe|trust, accept, think, suppose, assume, consider
hold|grasp, grip, carry, keep, possess, contain, host
bring|carry, take, deliver, fetch, convey, transport
happen|occur, take place, arise, come about, transpire, result
write|compose, draft, record, note, author, pen, jot down
provide|supply, offer, give, furnish, deliver, equip
sit|be seated, perch, settle, rest, take a seat
stand|rise, get up, remain, tolerate, endure, bear
lose|misplace, mislay, forfeit, drop, be defeated, fail
pay|compensate, remunerate, settle, reimburse, spend, reward
meet|encounter, gather, assemble, convene, satisfy, fulfil
include|contain, incorporate, involve, cover, comprise, encompass
continue|proceed, carry on, persist, resume, go on, keep up, maintain
set|place, put, establish, fix, arrange, adjust
learn|study, master, discover, find out, grasp, pick up
change|alter, modify, adjust, transform, revise, convert, shift
lead|guide, direct, head, manage, steer, command, conduct
understand|comprehend, grasp, follow, realize, see, appreciate
watch|observe, view, monitor, look at, see, guard
follow|pursue, track, trail, obey, comply with, succeed
stop|halt, cease, end, quit, pause, discontinue, prevent
create|make, produce, build, design, generate, form, establish
speak|talk, say, utter, address, communicate, lecture
read|study, peruse, scan, review, browse, interpret
allow|permit, let, enable, authorize, approve, accept
add|include, attach, append, insert, increase, combine
spend|expend, pay, use, invest, consume, pass
grow|increase, expand, develop, rise, flourish, cultivate
open|unlock, begin, start, launch, unfold, unseal
walk|stroll, stride, march, wander, hike, pace
win|succeed, triumph, prevail, gain, earn, achieve
offer|propose, provide, give, present, extend, volunteer
remember|recall, recollect, recognize, think of, keep in mind, retain
love|adore, cherish, treasure, admire, care for, enjoy
consider|think about, contemplate, regard, examine, weigh, study
appear|seem, look, emerge, arise, show up, surface
buy|purchase, acquire, get, obtain, pay for, invest in
wait|stay, remain, linger, pause, hold on, await
serve|assist, help, work for, attend, supply, provide
die|pass away, perish, expire, decease, fade
send|dispatch, transmit, forward, mail, ship, deliver
expect|anticipate, foresee, await, predict, assume, hope
build|construct, make, assemble, erect, create, develop
stay|remain, linger, wait, reside, continue, persist
fall|drop, descend, decline, collapse, tumble, decrease
cut|trim, slice, reduce, lower, chop, sever, clip
reach|arrive at, get to, attain, achieve, contact, extend
kill|eliminate, destroy, end, terminate, slay
remain|stay, continue, persist, endure, linger, last
suggest|propose, recommend, advise, indicate, imply, hint
raise|lift, elevate, increase, boost, raise up, bring up
pass|go by, proceed, hand, transfer, exceed, approve
sell|market, trade, vend, retail, deal in, peddle
require|need, demand, call for, necessitate, expect, involve
report|announce, state, communicate, describe, document, inform
decide|determine, choose, resolve, settle, conclude, select
pull|drag, tug, draw, haul, yank, tow
return|come back, go back, restore, give back, revert, reappear
explain|clarify, describe, interpret, justify, illustrate, account for
hope|wish, expect, desire, aspire, trust, long
develop|grow, evolve, expand, build, create, advance, mature
carry|transport, convey, bear, bring, hold, move
break|smash, shatter, fracture, crack, violate, interrupt
receive|get, obtain, accept, acquire, collect, gain
agree|concur, consent, accept, approve, assent, match
support|back, assist, help, encourage, endorse, uphold, sustain
hit|strike, beat, knock, punch, smack, slap
produce|make, create, generate, manufacture, yield, cause
eat|consume, dine, devour, ingest, feed, snack
cover|protect, shield, conceal, hide, include, wrap
catch|capture, seize, grab, trap, intercept, snatch
draw|sketch, illustrate, depict, pull, attract, extract
choose|select, pick, opt for, decide on, elect, prefer
cause|create, produce, trigger, lead to, generate, provoke
point|indicate, direct, aim, signal, show
listen|hear, attend, heed, pay attention, take note
realize|understand, recognize, grasp, see, appreciate, achieve
place|put, set, position, lay, locate, situate
close|shut, seal, end, conclude, lock, finish
involve|include, entail, require, contain, engage, implicate
increase|grow, rise, expand, boost, raise, enlarge, extend
reduce|decrease, cut, lower, lessen, diminish, shrink
apply|use, employ, implement, request, submit, put on
plan|arrange, design, organize, prepare, schedule, intend
prepare|ready, arrange, plan, organize, get ready, make
achieve|accomplish, attain, reach, complete, realize, gain
manage|run, direct, oversee, handle, control, supervise, cope
improve|enhance, better, upgrade, refine, boost, develop
describe|portray, depict, explain, characterize, detail, outline
discuss|talk about, debate, consider, examine, review, deliberate
determine|decide, establish, find out, settle, ascertain, resolve
establish|found, create, set up, institute, start, prove
identify|recognize, pinpoint, determine, spot, detect, name
indicate|show, signal, suggest, point to, reveal, demonstrate
maintain|keep, preserve, sustain, uphold, continue, assert
obtain|get, acquire, gain, secure, procure, earn
perform|carry out, execute, do, conduct, accomplish, act
present|show, display, introduce, offer, give, deliver
prevent|stop, avoid, block, hinder, prohibit, avert
protect|defend, guard, shield, safeguard, secure, preserve
prove|demonstrate, show, confirm, verify, establish, validate
purchase|buy, acquire, obtain, procure, get, invest in
recognize|identify, acknowledge, know, realize, accept, appreciate
reflect|consider, ponder, mirror, show, reveal, think about
represent|stand for, symbolize, depict, embody, act for, portray
seek|look for, search for, pursue, try, request, hunt
share|divide, split, distribute, exchange, communicate, contribute
solve|resolve, fix, settle, answer, work out, figure out
submit|present, hand in, send, propose, file, yield
succeed|triumph, prosper, thrive, win, accomplish, follow
suffer|endure, experience, undergo, bear, struggle
supply|provide, furnish, deliver, give, equip, stock
throw|toss, hurl, fling, cast, pitch, lob
treat|handle, deal with, regard, cure, heal, process
visit|call on, see, stop by, tour, drop in on, attend
wear|dress in, put on, sport, don, wear out
worry|fret, be anxious, trouble, concern, bother, stress
accept|receive, take, agree to, approve, admit, acknowledge
affect|influence, impact, change, alter, modify, touch
announce|declare, proclaim, publish, reveal, report, state
answer|reply, respond, retort, solve, react
argue|debate, dispute, contend, claim, quarrel, assert
arrange|organize, order, plan, set up, sort, schedule
arrive|come, reach, get to, appear, show up, land
assume|suppose, presume, believe, take on, adopt, accept
attack|assault, strike, charge, criticize, raid, invade
attempt|try, endeavor, seek, strive, undertake, venture
attend|go to, be present, visit, participate, appear at, frequent
avoid|evade, escape, dodge, shun, bypass, prevent
beat|defeat, overcome, strike, hit, conquer, surpass
borrow|take out, lend, loan, use, adopt
cancel|call off, abort, scrap, revoke, annul, abandon
check|verify, inspect, examine, confirm, test, review
claim|assert, state, declare, demand, maintain, allege
clean|wash, cleanse, scrub, wipe, tidy, clear
climb|ascend, scale, mount, rise, clamber
collect|gather, assemble, accumulate, compile, amass, pick up
compare|contrast, match, liken, weigh, juxtapose, relate
complain|grumble, protest, object, moan, criticize, grieve
complete|finish, conclude, accomplish, end, fulfil, finalize
confirm|verify, validate, prove, approve, endorse, affirm
connect|link, join, attach, unite, couple, associate
contain|hold, include, comprise, incorporate, carry, restrain
control|manage, direct, regulate, govern, command, restrain
convince|persuade, assure, satisfy, win over, sway
cook|prepare, make, bake, fry, boil, heat
copy|duplicate, replicate, reproduce, imitate, mimic, transcribe
count|calculate, tally, number, add up, total, matter
cry|weep, sob, wail, shout, call, howl
damage|harm, injure, hurt, impair, ruin, destroy
deal|handle, manage, trade, distribute, cope, treat
defend|protect, guard, shield, support, uphold, justify
deliver|bring, carry, transport, convey, supply, present
deny|refuse, reject, contradict, dispute, decline, withhold
depend|rely, count on, hinge on, rest on, trust
design|plan, create, devise, draft, invent, shape
destroy|ruin, demolish, wreck, devastate, wipe out, annihilate
discover|find, uncover, detect, learn, identify, realize
divide|split, separate, share, partition, distribute, segment
doubt|question, distrust, suspect, mistrust, wonder
drink|sip, gulp, swallow, consume, drain
drive|steer, operate, motivate, propel, push, ride
drop|fall, decline, decrease, let go, abandon, omit
earn|make, gain, receive, obtain, deserve, merit
encourage|motivate, inspire, support, urge, promote, cheer
end|finish, conclude, stop, terminate, cease, close
enjoy|like, appreciate, relish, love, savor, delight in
ensure|guarantee, make sure, secure, confirm, assure, certify
enter|come in, go in, access, input, join, record
escape|flee, get away, evade, break free, avoid, run away
examine|inspect, study, analyze, investigate, review, check
exist|live, be, survive, occur, remain, subsist
expand|grow, enlarge, extend, increase, broaden, widen
experience|undergo, encounter, face, feel, go through, meet
express|state, convey, communicate, voice, articulate, show
fail|flop, miss, fall short, collapse, break down, neglect
fear|dread, be afraid of, worry, panic, be scared of
fight|battle, combat, struggle, clash, oppose, contend
fill|load, pack, stuff, occupy, supply, satisfy
finish|complete, end, conclude, wrap up, finalize, accomplish
fit|suit, match, conform, belong, install, equip
fix|repair, mend, correct, resolve, attach, set
fly|soar, glide, flutter, wing, travel, flee
forget|overlook, neglect, omit, disregard, lose track of
form|create, shape, make, establish, develop, constitute
gain|obtain, acquire, earn, get, win, increase
gather|collect, assemble, accumulate, meet, compile, conclude
guess|estimate, suppose, predict, speculate, assume, surmise
handle|manage, deal with, control, operate, touch, treat
hang|suspend, dangle, hook, drape, attach
hate|dislike, despise, detest, loathe, resent
hide|conceal, cover, mask, obscure, disguise, shelter
hurt|harm, injure, wound, damage, pain, upset
imagine|picture, envision, visualize, suppose, think, dream
impress|amaze, affect, influence, inspire, wow
inform|tell, notify, advise, update, brief, alert
insist|demand, maintain, persist, assert, urge, require
introduce|present, launch, bring in, initiate, establish, propose
invite|ask, summon, welcome, request, call
join|connect, link, attach, unite, enter, participate
jump|leap, spring, hop, bound, vault, skip
kick|boot, punt, strike, hit
knock|tap, rap, bang, hit, strike
laugh|chuckle, giggle, chortle, smile, snicker
lay|place, put, set, deposit, spread, arrange
lend|loan, advance, give, provide, contribute
lie|recline, rest, lounge, fib, deceive
lift|raise, elevate, hoist, pick up, boost, remove
limit|restrict, confine, cap, curb, control, constrain
link|connect, join, attach, associate, relate, tie
look|glance, gaze, see, view, watch, seem, appear
mark|label, tag, indicate, note, grade, highlight
matter|count, signify, be important, weigh
measure|gauge, calculate, assess, evaluate, quantify, determine
mention|refer to, note, cite, state, remark, bring up
mind|object, care, notice, watch, look after, tend
miss|overlook, skip, lack, fail, long for, pass up
mix|blend, combine, merge, mingle, stir, unite
notice|see, observe, spot, detect, note, perceive
obey|comply, follow, observe, respect, abide by
occur|happen, take place, arise, appear, transpire
order|command, instruct, request, arrange, organize, purchase
organize|arrange, plan, coordinate, structure, sort, set up
own|possess, have, hold, keep, retain
pick|choose, select, pluck, gather, opt for, collect
plant|sow, seed, establish, place, put
prefer|favor, choose, like better, opt for, select
press|push, squeeze, compress, urge, iron
pretend|fake, feign, act, imitate, simulate, claim
print|publish, issue, reproduce, stamp, print out
promise|pledge, vow, guarantee, assure, swear, commit
promote|advertise, publicize, market, encourage, advance, elevate
publish|print, issue, release, distribute, post, broadcast
push|shove, press, drive, thrust, urge, promote
reach out|contact, approach, get in touch, connect
realise|understand, recognize, grasp, see, appreciate, achieve
recall|remember, recollect, retrieve, withdraw, revoke
recommend|suggest, advise, propose, endorse, advocate, approve
record|document, log, note, register, capture, store
refer|mention, cite, direct, consult, relate, pass on
refuse|decline, reject, deny, turn down, withhold, rebuff
relate|connect, associate, link, tell, narrate, apply
release|free, discharge, let go, launch, publish, issue
rely|depend, count on, trust, bank on, lean on
remove|delete, eliminate, take away, extract, erase, discard
repair|fix, mend, restore, correct, patch, service
repeat|redo, restate, echo, duplicate, reiterate, replicate
replace|substitute, change, swap, supersede, succeed, exchange
reply|answer, respond, retort, react, acknowledge
request|ask for, seek, solicit, demand, petition, require
rest|relax, pause, repose, lie down, break, sleep
reveal|disclose, show, expose, uncover, divulge, display
ride|drive, travel, cycle, journey, mount
ring|call, phone, chime, buzz, sound, toll
rise|ascend, climb, increase, grow, stand up, soar
roll|rotate, turn, spin, tumble, wheel, revolve
save|rescue, protect, keep, store, preserve, conserve
say|state, declare, mention, remark, express, utter
search|look for, seek, hunt, explore, investigate, scan
seize|grab, take, capture, snatch, grip, confiscate
select|choose, pick, opt for, elect, decide on
shake|tremble, quiver, shiver, vibrate, rattle, wave
shine|glow, gleam, sparkle, glitter, beam, excel
shoot|fire, launch, discharge, film, photograph
shout|yell, scream, call, cry, roar, bellow
shut|close, seal, lock, fasten, block
sign|endorse, autograph, initial, approve, signal
sing|chant, croon, hum, perform
sleep|rest, nap, doze, slumber, snooze
smell|sniff, scent, detect, stink
smile|grin, beam, smirk, laugh
sound|seem, appear, ring, resonate, signal
spread|extend, distribute, scatter, expand, disperse, circulate
start|begin, commence, launch, initiate, open, establish
state|declare, say, express, assert, announce, specify
steal|take, rob, pinch, swipe, embezzle, pilfer
stick|attach, adhere, glue, fasten, persist, remain
strike|hit, beat, knock, attack, impress, protest
study|learn, research, examine, analyze, review, investigate
suit|fit, match, satisfy, become, befit, please
supervise|oversee, manage, direct, monitor, control, run
suppose|assume, presume, think, believe, guess, imagine
surprise|amaze, astonish, shock, startle, stun
surround|encircle, enclose, encompass, ring, envelop
swim|bathe, paddle, float, dive
teach|instruct, educate, train, tutor, coach, inform
tear|rip, split, shred, rend, slit
test|examine, check, assess, evaluate, trial, verify
thank|appreciate, acknowledge, credit, recognize
think|believe, consider, reflect, suppose, imagine, ponder
touch|feel, handle, contact, reach, affect, move
train|teach, coach, instruct, educate, practice, prepare
travel|journey, tour, go, move, voyage, commute
trust|believe, rely on, depend on, count on, have faith in
vote|elect, choose, select, ballot, decide
wake|awaken, rouse, waken, get up, stir
wash|clean, rinse, cleanse, scrub, launder, bathe
waste|squander, misuse, lose, fritter away, burn through
welcome|greet, receive, accept, embrace, hail
wish|desire, want, hope, long, crave, yearn
wonder|ponder, speculate, question, think, marvel, ask oneself
accomplish|achieve, complete, attain, fulfil, carry out, finish
acquire|obtain, gain, get, buy, purchase, procure
adapt|adjust, modify, alter, tailor, accommodate, evolve
address|tackle, deal with, speak to, handle, discuss, focus on
adjust|change, modify, adapt, alter, tweak, fine-tune
administer|manage, run, direct, govern, dispense, supervise
admit|confess, acknowledge, concede, accept, allow in, grant
adopt|embrace, take on, accept, assume, choose, use
advance|progress, move forward, proceed, develop, promote, lend
advertise|promote, publicize, market, announce, broadcast
advise|counsel, recommend, suggest, guide, inform, warn
aim|target, intend, plan, strive, aspire, point
alert|warn, notify, inform, signal, caution
alter|change, modify, adjust, revise, amend, transform
analyze|examine, study, evaluate, investigate, assess, review
analyse|examine, study, evaluate, investigate, assess, review
anticipate|expect, foresee, predict, await, forecast
appoint|assign, name, designate, select, nominate, hire
appreciate|value, admire, recognize, enjoy, respect, be grateful for
approach|near, come close, advance, tackle, contact, address
approve|accept, authorize, endorse, sanction, ratify, agree to
assess|evaluate, judge, appraise, estimate, review, measure
assign|allocate, appoint, delegate, give, designate, allot
assist|help, aid, support, back, serve, facilitate
associate|connect, link, relate, correlate, join, ally
assure|guarantee, promise, reassure, ensure, convince
attach|fasten, connect, join, fix, secure, append
attract|draw, appeal to, lure, entice, pull, invite
authorize|approve, permit, allow, sanction, license, empower
benefit|help, profit, serve, aid, gain, advance
blame|accuse, fault, criticize, condemn, hold responsible
boost|increase, raise, enhance, strengthen, improve, lift
calculate|compute, work out, figure, count, estimate, determine
celebrate|commemorate, honor, mark, observe, party, rejoice
challenge|question, dispute, contest, defy, test, confront
characterize|describe, define, portray, distinguish, depict
clarify|explain, clear up, simplify, illuminate, define, elucidate
combine|merge, join, unite, blend, mix, integrate
comment|remark, observe, note, mention, state
commit|pledge, promise, dedicate, devote, perform, entrust
communicate|convey, express, share, tell, inform, transmit
compete|contend, rival, vie, challenge, contest
compile|assemble, collect, gather, put together, compose
comply|obey, conform, follow, adhere, observe, agree
compose|write, create, form, make up, draft, constitute
concentrate|focus, center, converge, think, condense
concern|worry, involve, affect, relate to, trouble, regard
conclude|end, finish, close, deduce, decide, infer
conduct|carry out, perform, run, lead, direct, manage
consist|comprise, contain, include, be made up of, be composed of
construct|build, assemble, erect, create, make, form
consult|confer, discuss, refer to, ask, seek advice
consume|use, eat, devour, spend, absorb, deplete
contact|reach, get in touch with, call, approach, communicate with
contribute|give, donate, provide, add, supply, help
convert|change, transform, turn, adapt, alter, switch
coordinate|organize, arrange, harmonize, manage, synchronize, align
correct|fix, amend, rectify, repair, adjust, revise
cost|charge, price, value, require
criticize|condemn, censure, fault, attack, disapprove
cross|traverse, span, go across, pass, bridge
deliberate|consider, ponder, discuss, debate, reflect
define|describe, explain, specify, determine, outline, characterize
delay|postpone, defer, hold up, stall, slow, put off
delete|remove, erase, eliminate, cut, cancel, wipe
demand|request, require, insist on, ask, claim, call for
demonstrate|show, prove, display, illustrate, exhibit, establish
depart|leave, go, exit, set off, withdraw, quit
derive|obtain, get, extract, draw, gain, originate
deserve|merit, earn, warrant, be worthy of, justify
detect|discover, notice, find, identify, spot, sense
dedicate|devote, commit, assign, give, pledge
direct|guide, manage, lead, control, instruct, aim
disappear|vanish, fade, evaporate, go away, dissolve
dismiss|discharge, fire, reject, discard, disregard, release
display|show, exhibit, present, reveal, demonstrate, feature
distinguish|differentiate, tell apart, discriminate, identify, separate
distribute|deliver, hand out, share, allocate, spread, circulate
dominate|control, rule, govern, command, overshadow, prevail
download|fetch, retrieve, get, transfer, save
draft|write, compose, prepare, outline, sketch, formulate
edit|revise, correct, amend, modify, proofread, rewrite
educate|teach, train, instruct, inform, school, tutor
eliminate|remove, get rid of, eradicate, delete, exclude, abolish
emerge|appear, arise, surface, come out, materialize
emphasize|stress, highlight, underline, accentuate, feature
employ|hire, use, engage, utilize, recruit, apply
enable|allow, permit, empower, facilitate, let, equip
engage|involve, participate, employ, attract, occupy, hire
enhance|improve, boost, strengthen, increase, enrich, augment
estimate|calculate, assess, approximate, gauge, evaluate, guess
evaluate|assess, judge, appraise, examine, review, rate
exceed|surpass, outdo, go beyond, top, exceed expectations
exchange|swap, trade, switch, replace, interchange
exclude|omit, leave out, bar, ban, reject, eliminate
execute|carry out, perform, implement, accomplish, complete, run
exhibit|display, show, present, demonstrate, reveal
explore|investigate, examine, research, study, survey, probe
expose|reveal, uncover, disclose, display, show, unmask
extend|expand, lengthen, enlarge, prolong, stretch, offer
facilitate|ease, enable, assist, help, simplify, promote
feature|include, highlight, present, star, showcase, spotlight
forecast|predict, project, estimate, anticipate, foresee
found|establish, create, set up, start, institute, launch
generate|produce, create, make, cause, yield, develop
govern|rule, control, manage, direct, regulate, administer
grant|give, award, allow, permit, concede, bestow
guarantee|ensure, promise, assure, warrant, secure, pledge
guide|lead, direct, steer, advise, conduct, escort
highlight|emphasize, stress, underline, spotlight, feature, mark
hire|employ, recruit, engage, appoint, take on, rent
honor|respect, praise, celebrate, recognize, esteem, fulfil
host|present, hold, organize, entertain, accommodate
ignore|disregard, neglect, overlook, dismiss, skip, snub
illustrate|show, demonstrate, depict, explain, exemplify, picture
implement|execute, apply, carry out, put into effect, enact, perform
imply|suggest, indicate, hint, mean, signify, insinuate
impose|enforce, levy, apply, inflict, dictate
indulge|pamper, spoil, gratify, satisfy, enjoy
influence|affect, shape, sway, impact, change, guide
inspect|examine, check, scrutinize, review, investigate, survey
inspire|motivate, encourage, stimulate, influence, energize, move
install|set up, fit, put in, place, establish, load
integrate|combine, merge, incorporate, unite, blend, include
intend|plan, mean, aim, propose, expect, design
interpret|explain, translate, understand, read, decode, construe
interrupt|disrupt, interfere, cut off, break in, halt, disturb
invest|put money into, fund, finance, spend, devote
investigate|examine, explore, inspect, research, study, probe
issue|release, publish, distribute, supply, announce, emit
judge|assess, evaluate, consider, rate, decide, appraise
justify|defend, explain, warrant, support, vindicate, validate
launch|start, begin, initiate, introduce, release, unveil
locate|find, discover, pinpoint, situate, position, place
maximize|increase, boost, enhance, expand, optimize
minimize|reduce, decrease, lessen, diminish, cut, downplay
modify|change, alter, adjust, adapt, revise, amend
monitor|observe, track, watch, check, supervise, oversee
motivate|inspire, encourage, drive, stimulate, prompt, push
negotiate|bargain, discuss, arrange, settle, mediate, broker
nominate|propose, name, appoint, select, suggest, designate
note|notice, observe, record, mention, register, write down
observe|watch, notice, see, monitor, comply with, remark
occupy|fill, inhabit, take up, hold, engage, seize
operate|run, work, function, manage, use, control
oppose|resist, object to, fight, counter, challenge, contest
optimize|improve, enhance, refine, perfect, maximize, streamline
outline|summarize, describe, sketch, draft, list, define
overcome|defeat, conquer, beat, master, surmount, survive
oversee|supervise, manage, direct, monitor, control, run
participate|take part, join, engage, contribute, share
persuade|convince, influence, sway, win over, induce, coax
possess|own, have, hold, keep, retain
postpone|delay, defer, put off, suspend, reschedule
pursue|chase, follow, seek, track, strive for, continue
predict|forecast, anticipate, foresee, project, estimate, expect
preserve|protect, keep, maintain, conserve, save, safeguard
prioritize|rank, order, emphasize, focus on, put first
proceed|continue, go on, advance, carry on, progress, move
process|handle, treat, manage, deal with, convert, prepare
pronounce|declare, announce, articulate, say, state
propose|suggest, recommend, offer, put forward, submit, intend
pull out|withdraw, extract, retreat, exit
qualify|be eligible, certify, entitle, modify, limit
question|ask, query, doubt, interrogate, challenge, examine
quote|cite, mention, repeat, recite, estimate, price
react|respond, reply, answer, behave, counter
rearrange|reorganize, reorder, shift, adjust, restructure
recover|regain, retrieve, heal, recuperate, restore, reclaim
recruit|hire, enlist, employ, sign up, engage, draft
reflect on|ponder, consider, contemplate, think about
regard|consider, view, see, deem, judge, look at
register|enroll, sign up, record, enter, log, list
regulate|control, manage, govern, monitor, adjust, oversee
reject|refuse, decline, turn down, dismiss, rebuff, deny
remind|prompt, jog memory, alert, cue, nudge
renew|restore, revive, refresh, extend, resume, update
rent|lease, hire, charter, let
reproduce|copy, duplicate, replicate, breed, recreate
research|study, investigate, examine, explore, analyze, probe
resign|quit, leave, step down, retire, abandon
resolve|solve, settle, fix, decide, determine, conclude
respond|answer, reply, react, retort, acknowledge
restore|repair, renew, rebuild, return, reinstate, revive
restrict|limit, confine, control, constrain, curb, regulate
retain|keep, hold, maintain, preserve, reserve, save
retire|withdraw, leave, step down, resign, stop working
review|examine, evaluate, assess, study, inspect, revise
revise|amend, edit, update, alter, correct, rework
reward|compensate, pay, award, honor, recognize, prize
satisfy|please, fulfil, meet, gratify, content, convince
schedule|arrange, plan, book, organize, set up, slot
score|earn, gain, achieve, win, rate, mark
secure|obtain, gain, protect, fasten, guarantee, safeguard
settle|resolve, decide, fix, establish, pay, calm
signal|indicate, gesture, show, communicate, mark, sign
simplify|streamline, clarify, ease, reduce, untangle
specify|state, define, detail, indicate, name, stipulate
sponsor|fund, finance, back, support, underwrite, promote
stimulate|encourage, motivate, inspire, spur, prompt, boost
store|keep, save, stock, hold, preserve, stash
strengthen|reinforce, fortify, bolster, boost, toughen, enhance
stress|emphasize, highlight, underline, pressure, strain, tension
structure|organize, arrange, build, design, shape, frame
substitute|replace, swap, exchange, switch, stand in for
summarize|sum up, outline, recap, condense, review, abstract
survey|examine, inspect, study, poll, assess, review
survive|endure, last, outlive, persist, remain, cope
suspect|believe, think, suppose, doubt, distrust, sense
sustain|maintain, support, continue, keep up, uphold, endure
target|aim at, focus on, direct, single out, pursue
tend|incline, be inclined, look after, care for, lean
terminate|end, stop, finish, conclude, cancel, discontinue
track|follow, trace, monitor, pursue, trail, record
transfer|move, shift, relocate, convey, hand over, transmit
transform|change, convert, alter, reshape, revolutionize, modify
translate|interpret, convert, render, transcribe, explain
transmit|send, transfer, broadcast, communicate, relay, convey
undergo|experience, endure, go through, suffer, face
undertake|commence, attempt, take on, assume, tackle, embark on
unite|join, combine, merge, link, ally, integrate
update|revise, refresh, modernize, upgrade, renew, amend
upgrade|improve, enhance, modernize, update, refine, promote
upload|post, transfer, send, submit, publish
urge|encourage, push, press, prompt, advise, persuade
utilize|use, employ, apply, exploit, harness
value|appreciate, treasure, prize, esteem, assess, rate
verify|confirm, check, validate, prove, substantiate, authenticate
view|see, watch, observe, regard, consider, look at
volunteer|offer, step forward, contribute, provide
warn|caution, alert, advise, notify, inform, forewarn
withdraw|remove, retreat, pull out, extract, retract, take out
witness|see, observe, watch, notice, view, testify
yield|produce, generate, give, surrender, provide, submit

good|fine, excellent, great, positive, satisfactory, decent, sound
new|novel, fresh, recent, modern, latest, original, current
first|initial, earliest, primary, foremost, original, leading
last|final, ultimate, closing, concluding, latest, previous
long|lengthy, extended, prolonged, extensive, protracted, tall
great|excellent, outstanding, superb, wonderful, huge, significant
little|small, tiny, minor, slight, brief, modest
own|personal, individual, private, particular
other|different, alternative, additional, another, remaining, further
old|elderly, aged, ancient, former, previous, outdated
right|correct, accurate, proper, appropriate, fair, just
big|large, huge, sizable, substantial, major, considerable
high|tall, elevated, lofty, towering, raised, great
different|distinct, dissimilar, varied, diverse, unlike, alternative
small|little, tiny, minor, modest, slight, compact
large|big, huge, vast, substantial, sizable, extensive
next|following, subsequent, upcoming, succeeding, adjacent
early|premature, initial, advance, prompt, timely, first
young|youthful, juvenile, junior, adolescent, immature, new
important|significant, crucial, essential, key, vital, major
few|scarce, limited, rare, sparse, a handful of, scant
public|common, shared, open, communal, general, civic
bad|poor, inferior, faulty, unsatisfactory, harmful, negative
same|identical, equal, matching, similar, equivalent, alike
able|capable, competent, skilled, qualified, proficient, fit
beautiful|lovely, attractive, gorgeous, stunning, pretty, elegant
happy|glad, cheerful, joyful, content, pleased, delighted
angry|furious, irate, mad, annoyed, enraged, upset
smart|clever, intelligent, bright, sharp, wise, stylish
sad|unhappy, sorrowful, gloomy, depressed, miserable, downcast
easy|simple, effortless, straightforward, uncomplicated, painless
hard|difficult, tough, challenging, demanding, firm, solid
difficult|hard, tough, challenging, complicated, demanding, tricky
simple|easy, plain, basic, straightforward, uncomplicated, clear
strong|powerful, sturdy, robust, tough, mighty, durable
weak|feeble, frail, fragile, faint, delicate, flimsy
fast|quick, rapid, swift, speedy, brisk, prompt
quick|fast, rapid, swift, speedy, prompt, brief
slow|sluggish, unhurried, gradual, leisurely, delayed
hot|warm, heated, burning, scorching, boiling, spicy
cold|chilly, cool, freezing, icy, frosty, unfriendly
warm|heated, mild, cozy, friendly, cordial, tepid
cool|chilly, cold, fresh, calm, composed, stylish
nice|pleasant, kind, lovely, agreeable, enjoyable, friendly
kind|caring, generous, gentle, considerate, thoughtful, compassionate
friendly|amiable, kind, warm, sociable, welcoming, cordial
clear|obvious, plain, evident, transparent, distinct, lucid
dark|dim, gloomy, shadowy, murky, black, unlit
light|bright, pale, lightweight, airy, gentle, illuminated
bright|brilliant, vivid, shining, radiant, smart, cheerful
heavy|weighty, hefty, massive, dense, bulky, intense
full|complete, filled, entire, packed, whole, crowded
empty|vacant, bare, blank, hollow, unoccupied, void
rich|wealthy, affluent, prosperous, abundant, lavish, opulent
poor|impoverished, needy, deprived, inferior, low, weak
cheap|inexpensive, affordable, economical, low-cost, budget
expensive|costly, pricey, dear, high-priced, valuable, lavish
free|complimentary, gratis, unrestricted, independent, available, clear
busy|occupied, engaged, active, hectic, swamped, working
ready|prepared, set, willing, available, organized, eager
sure|certain, confident, positive, convinced, definite
certain|sure, definite, positive, confident, particular, specific
real|actual, genuine, true, authentic, legitimate, factual
true|accurate, correct, real, factual, genuine, loyal
false|untrue, incorrect, wrong, fake, inaccurate, misleading
wrong|incorrect, mistaken, inaccurate, false, improper, unjust
correct|accurate, right, exact, precise, proper, true
possible|feasible, achievable, likely, viable, potential, practicable
impossible|unachievable, unfeasible, hopeless, unthinkable, unworkable
likely|probable, expected, possible, apt, liable, plausible
main|chief, principal, primary, central, key, major
major|significant, important, main, chief, leading, key
minor|small, slight, trivial, lesser, petty, insignificant
whole|entire, complete, full, total, intact, all
entire|whole, complete, full, total, absolute
total|complete, entire, whole, full, overall, absolute
special|particular, unique, exceptional, distinctive, specific, remarkable
particular|specific, certain, distinct, special, individual, precise
specific|particular, precise, exact, definite, explicit, distinct
general|common, broad, overall, universal, widespread, usual
common|usual, ordinary, frequent, typical, shared, standard
normal|usual, standard, regular, typical, ordinary, routine
usual|normal, typical, customary, regular, standard, habitual
regular|normal, standard, routine, consistent, steady, usual
strange|odd, unusual, weird, peculiar, bizarre, curious
odd|strange, unusual, peculiar, weird, irregular, uneven
unusual|rare, uncommon, strange, odd, extraordinary, atypical
rare|uncommon, scarce, unusual, infrequent, exceptional
famous|well-known, renowned, celebrated, notable, prominent, eminent
popular|well-liked, favored, fashionable, in demand, widespread, common
interesting|fascinating, engaging, intriguing, compelling, absorbing, appealing
boring|dull, tedious, monotonous, uninteresting, tiresome, bland
exciting|thrilling, exhilarating, stimulating, electrifying, gripping
funny|amusing, humorous, comical, hilarious, witty, odd
serious|grave, solemn, earnest, severe, critical, significant
safe|secure, protected, harmless, sheltered, reliable
dangerous|hazardous, risky, unsafe, perilous, harmful, threatening
healthy|fit, well, robust, nutritious, wholesome, sound
sick|ill, unwell, ailing, poorly, nauseous
clean|spotless, tidy, neat, pure, fresh, hygienic
dirty|filthy, grimy, soiled, unclean, messy, muddy
quiet|silent, calm, peaceful, hushed, still, soft
loud|noisy, booming, deafening, blaring, thunderous, vocal
soft|gentle, smooth, tender, mild, quiet, delicate
smooth|even, flat, sleek, polished, seamless, effortless
rough|coarse, uneven, harsh, rugged, approximate, bumpy
wide|broad, extensive, vast, spacious, expansive
narrow|thin, slim, tight, limited, restricted, confined
deep|profound, bottomless, intense, serious, thorough
short|brief, concise, small, little, compact, abrupt
tall|high, lofty, towering, big, giant
thin|slim, slender, lean, narrow, fine, sparse
fat|overweight, heavy, plump, large, thick
thick|dense, heavy, wide, solid, bulky
low|small, reduced, minimal, inferior, short, quiet
huge|enormous, massive, vast, gigantic, immense, tremendous
tiny|minute, small, miniature, little, minuscule, microscopic
enormous|huge, vast, massive, immense, gigantic, colossal
brave|courageous, bold, fearless, daring, heroic, valiant
afraid|scared, frightened, fearful, nervous, anxious, terrified
scared|afraid, frightened, fearful, nervous, alarmed, terrified
nervous|anxious, uneasy, tense, worried, apprehensive, jittery
calm|peaceful, relaxed, serene, tranquil, composed, quiet
tired|weary, exhausted, fatigued, sleepy, drained, worn out
proud|pleased, satisfied, honored, dignified, arrogant
glad|happy, pleased, delighted, grateful, thankful, cheerful
sorry|apologetic, regretful, remorseful, sad, sympathetic
excited|thrilled, eager, enthusiastic, animated, delighted
worried|anxious, concerned, uneasy, troubled, nervous, apprehensive
upset|distressed, troubled, hurt, disturbed, unhappy, annoyed
pleased|happy, glad, delighted, satisfied, content, gratified
grateful|thankful, appreciative, obliged, indebted
honest|truthful, sincere, frank, genuine, fair, candid
fair|just, equitable, impartial, reasonable, unbiased, honest
wise|sensible, prudent, sage, knowledgeable, shrewd, judicious
clever|smart, intelligent, bright, ingenious, sharp, astute
intelligent|smart, clever, bright, brilliant, sharp, wise
stupid|foolish, silly, unwise, dim, senseless, absurd
silly|foolish, absurd, ridiculous, childish, frivolous
crazy|insane, mad, wild, absurd, ridiculous, foolish
wild|untamed, savage, natural, unruly, chaotic, reckless
gentle|mild, soft, tender, kind, calm, moderate
polite|courteous, respectful, civil, gracious, well-mannered
rude|impolite, discourteous, disrespectful, insolent, abrupt
cruel|harsh, brutal, heartless, merciless, vicious, unkind
mean|unkind, nasty, cruel, stingy, average
nasty|unpleasant, horrible, vile, mean, offensive, unkind
terrible|awful, dreadful, horrible, appalling, atrocious, dire
awful|terrible, dreadful, horrible, unpleasant, appalling
horrible|dreadful, awful, terrible, hideous, nasty, ghastly
wonderful|marvelous, fantastic, superb, excellent, amazing, splendid
amazing|astonishing, incredible, remarkable, stunning, wonderful, impressive
excellent|outstanding, superb, exceptional, first-rate, great, superior
perfect|flawless, ideal, impeccable, faultless, complete, exact
fine|good, excellent, satisfactory, acceptable, delicate, thin
pretty|attractive, lovely, beautiful, charming, cute, fairly
ugly|unattractive, unsightly, hideous, plain, grotesque
lovely|beautiful, delightful, charming, attractive, pleasant
attractive|appealing, beautiful, handsome, pretty, charming, desirable
cute|adorable, sweet, charming, pretty, lovable
handsome|attractive, good-looking, striking, elegant, dashing
elegant|graceful, stylish, refined, sophisticated, polished, chic
modern|contemporary, current, up-to-date, recent, new, advanced
ancient|old, antique, archaic, historic, prehistoric
recent|new, latest, current, fresh, modern, late
current|present, existing, ongoing, contemporary, up-to-date, prevailing
future|upcoming, coming, forthcoming, prospective, later, eventual
past|former, previous, prior, earlier, bygone
previous|prior, former, earlier, preceding, past
final|last, ultimate, closing, concluding, definitive
initial|first, opening, starting, early, primary
basic|fundamental, essential, simple, elementary, core, primary
essential|vital, crucial, necessary, fundamental, key, indispensable
necessary|essential, required, needed, vital, mandatory, requisite
vital|essential, crucial, critical, important, key, indispensable
crucial|critical, vital, essential, key, decisive, pivotal
critical|crucial, vital, key, important, urgent, disapproving
key|main, critical, crucial, central, essential, primary
central|main, middle, core, key, chief, focal
primary|main, chief, principal, first, key, prime
significant|important, notable, considerable, meaningful, substantial, major
considerable|substantial, significant, large, sizable, notable, ample
substantial|considerable, significant, large, sizable, ample, solid
sufficient|enough, adequate, ample, plenty, satisfactory
enough|sufficient, adequate, ample, plenty, satisfactory
adequate|sufficient, enough, acceptable, satisfactory, suitable
appropriate|suitable, proper, fitting, apt, relevant, right
suitable|appropriate, fitting, proper, apt, acceptable, right
proper|appropriate, correct, suitable, right, formal, fitting
relevant|pertinent, applicable, related, appropriate, germane
available|accessible, obtainable, free, on hand, ready
effective|successful, efficient, productive, powerful, useful, efficacious
efficient|effective, productive, streamlined, economical, organized, capable
successful|prosperous, thriving, victorious, effective, profitable, flourishing
useful|helpful, practical, valuable, beneficial, handy, worthwhile
helpful|useful, beneficial, supportive, valuable, handy, cooperative
valuable|precious, worthwhile, useful, important, costly, prized
positive|optimistic, favorable, good, constructive, confident, upbeat
negative|adverse, unfavorable, pessimistic, harmful, bad, critical
active|busy, energetic, lively, dynamic, engaged, functioning
open|accessible, available, unlocked, frank, public, receptive
private|personal, confidential, secret, exclusive, individual
personal|private, individual, own, intimate, subjective
professional|expert, skilled, qualified, competent, businesslike, career
social|communal, public, collective, societal, sociable
national|nationwide, domestic, federal, countrywide, public
international|global, worldwide, multinational, foreign, universal
local|regional, community, nearby, neighborhood, municipal
global|worldwide, international, universal, comprehensive, overall
economic|financial, fiscal, monetary, commercial, cost-effective
financial|economic, fiscal, monetary, budgetary, commercial
political|governmental, civic, partisan, diplomatic, legislative
human|personal, humane, mortal, physical, people
natural|normal, organic, genuine, innate, inherent, wild
physical|bodily, material, tangible, concrete, actual
mental|intellectual, cognitive, psychological, emotional
legal|lawful, legitimate, valid, authorized, judicial
medical|clinical, health, therapeutic
technical|specialized, scientific, mechanical, practical, expert
complex|complicated, intricate, involved, elaborate, difficult, sophisticated
complicated|complex, intricate, involved, difficult, tricky, elaborate
detailed|thorough, comprehensive, elaborate, exhaustive, precise, specific
exact|precise, accurate, correct, specific, perfect, strict
precise|exact, accurate, specific, careful, meticulous, detailed
accurate|correct, exact, precise, right, true, reliable
reliable|dependable, trustworthy, consistent, steady, faithful, sound
consistent|steady, uniform, regular, constant, dependable, compatible
constant|continuous, steady, persistent, unchanging, perpetual, consistent
steady|stable, constant, regular, consistent, firm, even
stable|steady, secure, firm, balanced, solid, constant
secure|safe, protected, stable, firm, certain, confident
strict|rigorous, stern, severe, firm, exact, rigid
firm|solid, hard, steady, secure, resolute, company
flexible|adaptable, versatile, pliable, adjustable, accommodating
independent|self-reliant, autonomous, separate, free, self-sufficient
similar|alike, comparable, related, analogous, akin, close
equal|equivalent, identical, same, matching, even, uniform
various|diverse, assorted, different, several, varied, numerous
several|some, various, a few, numerous, many, multiple
many|numerous, countless, a lot of, plenty of, several, abundant
much|a lot, plenty, a great deal, considerable
more|additional, extra, further, increased, added, greater
less|fewer, smaller, reduced, lower, lesser
most|majority, nearly all, the bulk of, greatest
least|fewest, smallest, lowest, minimum
extra|additional, more, further, spare, added, supplementary
additional|extra, further, more, supplementary, added, new
further|additional, more, extra, supplementary, farther
complete|entire, whole, full, total, finished, absolute
open-minded|receptive, tolerant, unbiased, broad-minded
direct|straight, immediate, frank, candid, explicit, blunt
immediate|instant, prompt, direct, urgent, nearby, quick
urgent|pressing, critical, immediate, important, crucial, compelling
sudden|abrupt, unexpected, rapid, swift, quick
gradual|slow, steady, progressive, moderate, gentle
familiar|known, recognizable, well-known, common, acquainted, usual
obvious|clear, evident, plain, apparent, visible, unmistakable
apparent|evident, obvious, clear, visible, seeming, plain
visible|noticeable, apparent, evident, clear, observable, seen
hidden|concealed, secret, invisible, covered, unseen, obscure
secret|hidden, confidential, private, covert, classified
unique|distinctive, singular, exclusive, unmatched, rare, special
original|first, initial, novel, creative, innovative, authentic
creative|inventive, imaginative, original, innovative, artistic, inspired
innovative|inventive, original, creative, novel, pioneering, groundbreaking
traditional|conventional, classic, customary, established, standard, orthodox
classic|traditional, timeless, typical, definitive, vintage
typical|usual, normal, standard, characteristic, representative, common
standard|normal, usual, typical, regular, conventional, benchmark
formal|official, proper, ceremonial, conventional, structured
official|formal, authorized, approved, authentic, legitimate
informal|casual, relaxed, unofficial, easygoing, friendly
casual|informal, relaxed, easygoing, offhand, occasional
careful|cautious, attentive, prudent, meticulous, thorough, watchful
careless|negligent, sloppy, thoughtless, reckless, inattentive
patient|tolerant, understanding, calm, persistent, forbearing
eager|keen, enthusiastic, willing, avid, anxious
keen|eager, enthusiastic, sharp, intense, avid, interested
willing|ready, prepared, eager, agreeable, happy, keen
loyal|faithful, devoted, dedicated, true, reliable, steadfast
generous|giving, charitable, kind, lavish, liberal, bountiful
responsible|accountable, liable, dependable, reliable, mature, in charge
confident|assured, certain, sure, self-assured, positive, bold
aware|conscious, mindful, informed, alert, cognizant, knowledgeable
alone|solitary, isolated, lonely, unaccompanied, single, solo
lonely|isolated, alone, lonesome, solitary, forlorn
alive|living, live, breathing, active, lively, animated
dead|deceased, lifeless, gone, departed, inactive, defunct
fresh|new, recent, crisp, clean, novel, original
ripe|mature, ready, developed, seasoned
sweet|sugary, pleasant, kind, charming, lovely, cute
bitter|harsh, sour, resentful, acrid, sharp
sharp|keen, pointed, acute, clever, sudden, distinct
dull|boring, tedious, dim, blunt, uninteresting, flat
broad|wide, extensive, comprehensive, general, vast, sweeping
narrow-minded|intolerant, biased, prejudiced, closed-minded
near|close, nearby, adjacent, neighboring, approaching
far|distant, remote, faraway, far-off, much
distant|far, remote, faraway, far-off, aloof
close|near, nearby, adjacent, intimate, tight, similar
nearby|close, near, adjacent, neighboring, local
foreign|overseas, alien, external, international, unfamiliar, exotic
strong-willed|determined, resolute, stubborn
powerful|strong, mighty, potent, influential, forceful, dominant
lucky|fortunate, blessed, favored, happy
fortunate|lucky, blessed, favored, privileged, providential
unfortunate|unlucky, regrettable, sad, unhappy, ill-fated
dear|beloved, cherished, precious, expensive, costly
cheerful|happy, jolly, merry, bright, upbeat, sunny
lively|energetic, vibrant, animated, spirited, dynamic, vivacious
quick-witted|sharp, clever, astute
bold|daring, brave, confident, audacious, striking, fearless
shy|timid, bashful, reserved, modest, reticent
modest|humble, unassuming, moderate, small, simple, unpretentious
humble|modest, unassuming, meek, simple, lowly
ideal|perfect, model, optimal, best, utopian
best|finest, greatest, top, optimal, leading, supreme
better|superior, improved, finer, preferable, greater
worse|inferior, poorer, lower, deteriorated
worst|poorest, lowest, least, most inferior
superior|better, higher, greater, excellent, senior, premium
inferior|lesser, lower, poorer, substandard, secondary
senior|older, higher, superior, chief, leading, elder
junior|younger, lower, subordinate, minor, secondary
top|highest, best, leading, foremost, chief, peak
bottom|lowest, base, foot, underside, floor
upper|higher, top, superior, elevated
lower|reduced, smaller, inferior, beneath, cut
inner|internal, interior, inside, central, private
outer|external, exterior, outside, outward, peripheral
internal|inner, interior, inside, domestic, in-house
external|outer, exterior, outside, foreign, outward
average|mean, typical, ordinary, standard, medium, normal
ordinary|normal, common, usual, regular, standard, everyday
plain|simple, clear, basic, obvious, unadorned, ordinary
minimal|minimum, slight, negligible, small, least
maximum|greatest, highest, top, utmost, peak, largest
minimum|least, lowest, smallest, minimal, slightest
vast|huge, immense, enormous, extensive, massive, boundless
massive|huge, enormous, immense, colossal, substantial, giant
rapid|fast, quick, swift, speedy, brisk, hasty
swift|fast, quick, rapid, speedy, prompt, brisk
brief|short, concise, quick, momentary, succinct, fleeting
concise|brief, short, succinct, compact, terse, pithy
clear-cut|definite, distinct, plain
definite|certain, clear, explicit, specific, fixed, sure
vague|unclear, ambiguous, imprecise, hazy, indefinite, fuzzy
willingness|readiness, eagerness, enthusiasm, inclination
wealthy|rich, affluent, prosperous, well-off, moneyed
hungry|starving, famished, ravenous, peckish
thirsty|parched, dry, dehydrated
fun|enjoyable, entertaining, amusing, pleasant, lively
enjoyable|pleasant, delightful, fun, entertaining, pleasurable
pleasant|nice, agreeable, enjoyable, pleasing, lovely, delightful
unpleasant|disagreeable, nasty, awful, offensive, horrible
comfortable|cozy, relaxed, snug, pleasant, at ease, roomy
convenient|handy, suitable, accessible, useful, practical, nearby
practical|useful, functional, realistic, sensible, pragmatic, workable
realistic|practical, sensible, reasonable, feasible, lifelike, credible
reasonable|sensible, fair, logical, rational, moderate, sound
logical|rational, reasonable, sensible, sound, coherent, valid
sensible|reasonable, wise, practical, logical, prudent, sound
valid|legitimate, sound, logical, genuine, legal, effective
productive|fruitful, efficient, effective, prolific, profitable
profitable|lucrative, rewarding, gainful, productive, beneficial
competitive|aggressive, ambitious, rival, cutthroat, affordable
ambitious|driven, aspiring, determined, enterprising, motivated
determined|resolute, decided, firm, committed, persistent, driven
committed|dedicated, devoted, loyal, steadfast, resolute
dedicated|committed, devoted, loyal, faithful, wholehearted
skilled|expert, proficient, accomplished, capable, competent, talented
talented|gifted, skilled, able, accomplished, brilliant, capable
experienced|seasoned, skilled, expert, practiced, knowledgeable, veteran
capable|able, competent, skilled, proficient, qualified, efficient
competent|capable, able, proficient, qualified, skilled, adequate
qualified|certified, licensed, eligible, trained, competent, capable
expert|specialist, skilled, proficient, knowledgeable, master, authority
strategic|tactical, planned, calculated, deliberate, key
annual|yearly, once a year, per annum
daily|everyday, day-to-day, routine, diurnal
weekly|once a week, every week
monthly|once a month, every month
frequent|regular, common, repeated, recurring, habitual, constant
occasional|infrequent, periodic, sporadic, intermittent, rare
permanent|lasting, enduring, perpetual, stable, fixed, durable
temporary|short-term, interim, provisional, transient, brief
excessive|extreme, too much, undue, unreasonable, inordinate
extreme|severe, intense, drastic, excessive, utmost, radical
severe|harsh, serious, extreme, intense, strict, critical
intense|strong, extreme, fierce, powerful, acute, passionate
mild|gentle, moderate, slight, soft, light, calm
moderate|average, reasonable, medium, mild, modest, fair
harsh|severe, cruel, stern, rough, strict, brutal
tough|hard, strong, difficult, resilient, durable, demanding
eventual|final, ultimate, resulting, later, subsequent
ultimate|final, eventual, last, utmost, supreme, best
absolute|complete, total, utter, outright, perfect, unconditional
pure|clean, unmixed, clear, genuine, absolute, sheer
broken|damaged, cracked, shattered, faulty, defective, smashed
quiet-spoken|soft-spoken
tidy|neat, orderly, clean, organized, trim
neat|tidy, orderly, clean, organized, smart, well-kept
messy|untidy, disorderly, chaotic, cluttered, dirty, sloppy
latest|newest, most recent, current, up-to-date, modern
dry|arid, parched, dehydrated, dull, plain
wet|damp, soaked, moist, drenched, soggy, rainy
round|circular, spherical, curved, rounded
straight|direct, level, honest, upright, even, aligned
flat|level, even, smooth, horizontal, dull
lazy|idle, inactive, sluggish, slothful, lethargic
grand|magnificent, impressive, splendid, majestic, great
magnificent|splendid, grand, impressive, superb, glorious, majestic
fantastic|wonderful, marvelous, superb, amazing, excellent, incredible
incredible|unbelievable, amazing, astonishing, extraordinary, remarkable
remarkable|extraordinary, notable, striking, impressive, outstanding
outstanding|exceptional, excellent, superb, remarkable, prominent, unpaid
exceptional|outstanding, extraordinary, remarkable, unusual, rare
extraordinary|remarkable, exceptional, amazing, unusual, incredible
impressive|striking, remarkable, imposing, magnificent, admirable
notable|remarkable, significant, noteworthy, important, prominent
blank|empty, bare, unmarked, clean, vacant

quickly|rapidly, fast, swiftly, speedily, promptly, hastily
slowly|gradually, leisurely, unhurriedly, steadily, sluggishly
very|extremely, highly, really, truly, exceedingly, remarkably
really|truly, genuinely, actually, very, indeed, honestly
also|too, as well, additionally, besides, furthermore, likewise
often|frequently, regularly, repeatedly, commonly, usually, many times
however|nevertheless, nonetheless, yet, still, but, though
always|constantly, forever, continually, invariably, perpetually, ever
never|not ever, at no time, under no circumstances, not once
sometimes|occasionally, at times, now and then, periodically, from time to time
usually|generally, normally, typically, ordinarily, mostly, commonly
again|once more, anew, afresh, another time, repeatedly
already|previously, before, by now, so far, earlier
almost|nearly, practically, virtually, about, approximately, close to
quite|fairly, rather, somewhat, pretty, completely, entirely
rather|fairly, quite, somewhat, slightly, instead, preferably
probably|likely, presumably, perhaps, maybe, possibly, doubtless
perhaps|maybe, possibly, conceivably, perchance
maybe|perhaps, possibly, conceivably
certainly|definitely, surely, undoubtedly, absolutely, indeed, of course
definitely|certainly, absolutely, surely, undoubtedly, clearly, positively
clearly|obviously, evidently, plainly, distinctly, apparently, undoubtedly
simply|merely, just, only, plainly, easily, purely
easily|effortlessly, readily, simply, smoothly, comfortably
finally|eventually, ultimately, at last, lastly, in the end
eventually|finally, ultimately, at last, in time, sooner or later
especially|particularly, notably, specifically, chiefly, mainly, exceptionally
particularly|especially, notably, specifically, chiefly, particularly so
mainly|chiefly, mostly, primarily, principally, largely, predominantly
mostly|largely, mainly, chiefly, generally, primarily, predominantly
generally|usually, normally, typically, mostly, broadly, commonly
nearly|almost, practically, virtually, about, approximately
completely|totally, entirely, fully, wholly, absolutely, utterly
totally|completely, entirely, fully, wholly, absolutely, utterly
fully|completely, entirely, totally, wholly, thoroughly
entirely|completely, totally, fully, wholly, absolutely, altogether
exactly|precisely, accurately, specifically, just, correctly, strictly
directly|straight, immediately, right away, personally, candidly
immediately|instantly, at once, right away, promptly, directly, now
suddenly|abruptly, unexpectedly, all of a sudden, quickly, swiftly
recently|lately, newly, freshly, of late, not long ago
currently|now, presently, at present, at the moment, nowadays
soon|shortly, before long, presently, in a moment, quickly
later|afterward, subsequently, thereafter, eventually, next
early on|initially, at first, at the start
together|jointly, collectively, in unison, side by side, mutually
instead|rather, alternatively, in place of, as an alternative
therefore|thus, hence, consequently, accordingly, so, as a result
thus|therefore, hence, consequently, accordingly, so
moreover|furthermore, besides, in addition, additionally, also
furthermore|moreover, besides, in addition, additionally, also
although|though, even though, while, whereas, despite the fact that
because|since, as, due to, owing to, given that
despite|in spite of, notwithstanding, regardless of, even with
actually|really, in fact, truly, indeed, genuinely
indeed|certainly, really, truly, in fact, absolutely
only|just, merely, solely, simply, exclusively
just|only, simply, merely, exactly, barely, fair
merely|only, simply, just, purely, solely
highly|very, extremely, greatly, exceedingly, exceptionally
greatly|considerably, substantially, significantly, hugely, enormously
significantly|considerably, substantially, notably, markedly, meaningfully
extremely|very, exceedingly, highly, exceptionally, intensely, immensely
slightly|a little, somewhat, marginally, faintly, a bit
carefully|cautiously, attentively, meticulously, thoroughly, closely
properly|correctly, appropriately, suitably, accurately, adequately
correctly|accurately, properly, rightly, precisely, exactly
successfully|effectively, well, triumphantly, productively
effectively|efficiently, successfully, productively, essentially, practically
regularly|frequently, often, routinely, habitually, consistently
frequently|often, regularly, repeatedly, commonly, habitually
rarely|seldom, infrequently, hardly ever, occasionally
seldom|rarely, infrequently, hardly ever, scarcely
quietly|silently, softly, calmly, peacefully, discreetly
loudly|noisily, aloud, vociferously, boisterously
happily|cheerfully, gladly, joyfully, contentedly, willingly
sadly|unhappily, sorrowfully, regrettably, unfortunately
badly|poorly, terribly, awfully, inadequately, severely
well|properly, nicely, satisfactorily, skillfully, thoroughly, fine
fast-paced|quick, rapid
hard-working|diligent, industrious, conscientious
honestly|truthfully, sincerely, frankly, openly, candidly
seriously|gravely, earnestly, solemnly, severely, sincerely
truly|really, genuinely, sincerely, honestly, indeed, truthfully
obviously|clearly, evidently, plainly, apparently, naturally
apparently|seemingly, evidently, ostensibly, clearly, reportedly
basically|essentially, fundamentally, primarily, mainly, in essence
essentially|basically, fundamentally, primarily, in essence, effectively
naturally|of course, normally, instinctively, inherently, obviously
initially|at first, originally, to begin with, first, early on
originally|initially, at first, first, primarily, creatively
previously|before, earlier, formerly, beforehand, prior
approximately|roughly, about, around, nearly, almost, close to
roughly|approximately, about, around, nearly, harshly
largely|mostly, mainly, chiefly, primarily, predominantly
partly|partially, somewhat, in part, to some extent
equally|evenly, similarly, likewise, uniformly, as well
similarly|likewise, equally, correspondingly, in the same way
otherwise|alternatively, if not, differently, or else
anyway|anyhow, regardless, in any case, nevertheless
everywhere|all over, throughout, far and wide, universally
somewhere|someplace, anywhere, about
here|present, in this place, now
there|in that place, yonder, at that point
nowadays|today, these days, currently, now
today|nowadays, currently, now, this day
forever|always, permanently, eternally, endlessly, perpetually
ever|always, at any time, constantly
still|yet, even now, nevertheless, calm, motionless
yet|still, so far, but, however, nevertheless

time|period, moment, occasion, era, duration, age
person|individual, human, being, character, someone, soul
year|twelve months, annum, period, season
way|method, manner, approach, means, route, path
day|date, daytime, period, era
thing|object, item, article, matter, entity, element
man|gentleman, male, guy, fellow, person
world|earth, globe, planet, society, sphere, realm
life|existence, living, being, lifetime, vitality, lifestyle
hand|palm, help, assistance, worker, side
part|portion, section, piece, segment, component, share
child|kid, youngster, minor, infant, offspring, youth
eye|vision, sight, view, observation, attention
woman|lady, female, madam
place|location, site, spot, area, position, venue
week|seven days, period, workweek
case|instance, example, situation, matter, occurrence, container
point|aspect, detail, issue, matter, item, idea, purpose
government|administration, authority, state, regime, leadership, cabinet
company|business, firm, organization, corporation, enterprise, venture
number|figure, digit, quantity, amount, total, numeral
group|team, collection, cluster, set, band, gathering
problem|issue, difficulty, trouble, challenge, complication, obstacle
fact|truth, reality, detail, information, certainty, data
business|company, firm, enterprise, trade, commerce, industry
system|structure, method, process, scheme, network, framework
program|plan, schedule, scheme, project, application, software
question|query, inquiry, issue, matter, problem, doubt
work|job, task, labor, employment, effort, occupation
issue|problem, matter, concern, topic, question, edition
side|edge, flank, aspect, team, angle, border
kind|type, sort, variety, class, category, form
head|leader, chief, director, boss, top, mind
house|home, residence, dwelling, property, building, household
service|assistance, help, support, work, maintenance, aid
friend|companion, partner, ally, colleague, mate, associate
father|dad, parent, papa, founder
power|strength, energy, force, authority, control, influence
hour|time, period, moment
game|match, contest, sport, competition, play
line|row, queue, rule, stripe, course, sentence
end|finish, conclusion, close, termination, limit, goal
member|participant, associate, affiliate, part, constituent
law|rule, regulation, statute, act, legislation, principle
car|vehicle, automobile, auto, motor
city|town, metropolis, municipality, urban area
community|society, public, neighborhood, population, group
name|title, label, designation, term, reputation
president|leader, head, chief, chairman, director
team|group, squad, crew, unit, side, staff
minute|moment, instant, second, record
idea|concept, notion, thought, plan, suggestion, view
kid|child, youngster, youth, minor
body|figure, form, frame, organization, main part
information|data, facts, details, knowledge, intelligence, news
back|rear, reverse, end, spine
parent|father, mother, guardian, source, origin
face|countenance, features, front, surface, aspect, expression
others|the rest, the remainder, other people
level|degree, grade, standard, stage, tier, layer
office|workplace, bureau, department, position, agency
door|entrance, doorway, gateway, portal, opening, exit
health|wellness, fitness, condition, well-being, vigor
art|craft, creativity, artwork, skill, painting
war|conflict, battle, combat, fighting, hostilities
history|past, record, background, chronicle, heritage
party|celebration, gathering, event, function, group, faction
result|outcome, effect, consequence, product, conclusion, finding
morning|dawn, daybreak, forenoon, sunrise, a.m.
reason|cause, purpose, motive, rationale, explanation, grounds
research|study, investigation, analysis, inquiry, exploration, examination
girl|lass, young woman, daughter, miss, maiden
guy|man, fellow, gentleman, person
moment|instant, second, minute, time, juncture, point
air|atmosphere, sky, breeze, manner, appearance
teacher|instructor, educator, tutor, trainer, lecturer, coach
force|strength, power, energy, pressure, army, influence
education|learning, schooling, teaching, training, instruction, knowledge
foot|base, bottom, paw
boy|lad, youngster, son, youth, kid
age|era, period, epoch, generation, years, time
policy|rule, guideline, procedure, strategy, plan, approach
everything|all, every item, the whole lot, the lot
process|procedure, method, operation, system, technique, course
music|melody, tune, song, harmony, sound
market|marketplace, mart, bazaar, industry, demand, economy
sense|feeling, perception, meaning, sensation, awareness, judgment
nation|country, state, land, people, realm
plan|scheme, strategy, proposal, design, program, blueprint
college|university, institute, academy, school
interest|curiosity, concern, attention, enthusiasm, share, benefit
death|demise, passing, end, loss, fatality
experience|knowledge, skill, background, practice, event, adventure
effect|result, outcome, consequence, impact, influence
class|category, type, group, lesson, course, grade
control|authority, command, power, management, regulation, supervision
care|attention, concern, caution, protection, supervision, worry
field|area, domain, sector, meadow, sphere, discipline
development|growth, progress, advancement, expansion, evolution, improvement
role|function, part, position, job, duty, capacity
effort|attempt, try, work, endeavor, exertion, struggle
rate|speed, pace, ratio, percentage, charge, price
heart|core, center, essence, spirit, soul, middle
drug|medicine, medication, remedy, treatment
show|exhibition, display, performance, presentation, program
leader|head, chief, director, manager, boss, captain
light|illumination, glow, brightness, lamp, radiance
voice|tone, sound, speech, opinion, expression
wife|spouse, partner, bride, mate
police|law enforcement, officers, authorities
mind|intellect, brain, intelligence, thinking, opinion
price|cost, charge, fee, rate, value, expense
report|account, statement, review, record, summary, document
decision|choice, conclusion, ruling, resolution, judgment, verdict
son|boy, child, offspring, descendant
view|opinion, outlook, perspective, scene, vista, sight
relationship|connection, association, bond, link, partnership, rapport
town|city, village, borough, municipality, community
road|street, route, highway, path, avenue, lane
arm|limb, branch, division, section
difference|distinction, contrast, variation, disparity, gap, discrepancy
value|worth, importance, price, merit, benefit, significance
building|structure, edifice, construction, property, premises
action|act, deed, step, measure, move, activity
model|example, pattern, design, version, standard, prototype
season|period, term, time, spell, quarter
society|community, public, population, culture, civilization, association
tax|levy, duty, tariff, charge, toll, fee
director|manager, head, chief, executive, leader, supervisor
position|location, place, job, post, role, stance
player|participant, competitor, contestant, athlete, performer
record|document, file, log, register, account, archive
paper|document, sheet, report, article, essay, newspaper
space|room, area, gap, capacity, expanse, place
ground|earth, soil, land, floor, terrain, basis
form|shape, structure, type, document, format, style
event|occasion, incident, occurrence, function, happening, affair
official|officer, representative, administrator, executive, authority
matter|subject, issue, topic, affair, concern, material
center|middle, core, heart, hub, focus, midpoint
couple|pair, duo, partners, two, a few
site|location, place, spot, venue, position, website
project|plan, venture, task, scheme, undertaking, assignment
activity|action, pursuit, task, exercise, operation, movement
star|celebrity, lead, principal, hero, idol
table|chart, list, grid, desk, schedule, index
need|requirement, necessity, demand, want, lack
court|tribunal, bench, courtroom, yard
oil|fuel, petroleum, lubricant, grease
situation|circumstance, condition, position, state, case, scenario
cost|price, expense, charge, fee, expenditure, outlay
industry|sector, business, trade, field, manufacturing, commerce
figure|number, digit, shape, form, character, amount
street|road, avenue, lane, boulevard, way
image|picture, photo, likeness, representation, impression, reputation
phone|telephone, mobile, cell, handset
data|information, facts, figures, statistics, details, input
picture|image, photo, illustration, drawing, portrait, scene
practice|routine, habit, exercise, training, custom, method
piece|part, portion, fragment, item, section, component
land|ground, earth, territory, country, property, region
product|item, goods, commodity, merchandise, creation, result
doctor|physician, medic, practitioner, surgeon, clinician
wall|barrier, partition, fence, divider, panel
patient|client, invalid, sufferer, case
worker|employee, laborer, staff member, operative, hand
news|information, report, update, announcement, bulletin, story
test|exam, trial, assessment, evaluation, check, quiz
movie|film, picture, motion picture, feature
north|northern, upward, polar
love|affection, devotion, fondness, passion, adoration, care
support|assistance, help, backing, aid, encouragement, sponsorship
technology|tech, equipment, machinery, innovation, engineering
step|stage, phase, measure, action, pace, move
baby|infant, newborn, child, toddler
computer|machine, PC, laptop, processor, device
type|kind, sort, category, class, variety, style
attention|focus, notice, awareness, concentration, consideration, care
film|movie, picture, motion picture, recording, layer, coating
tree|plant, timber, sapling, shrub
source|origin, root, cause, supplier, reference, basis
organization|company, institution, association, body, group, structure
hair|locks, tresses, mane, strands
window|pane, opening, glass, opportunity
evidence|proof, confirmation, indication, sign, testimony, data
choice|option, selection, alternative, preference, decision, pick
goal|aim, objective, target, purpose, ambition, intention
property|possession, asset, estate, land, feature, attribute
economy|market, finance, wealth, thrift, savings
benefit|advantage, gain, profit, merit, perk, reward
condition|state, situation, circumstance, requirement, term, shape
detail|particular, aspect, element, feature, specific, point
analysis|examination, study, evaluation, review, assessment, investigation
opportunity|chance, opening, possibility, occasion, prospect
customer|client, buyer, consumer, patron, shopper, purchaser
client|customer, patron, buyer, consumer, account, user
employee|worker, staff member, team member, personnel, hire
manager|supervisor, director, administrator, boss, executive, head
staff|employees, workforce, personnel, team, crew
budget|allowance, allocation, funds, estimate, plan
profit|gain, earnings, return, revenue, income, yield
revenue|income, earnings, proceeds, receipts, turnover, sales
sales|selling, revenue, trade, transactions, commerce
growth|increase, expansion, development, rise, progress, gain
strategy|plan, approach, tactic, method, policy, scheme
meeting|gathering, conference, session, assembly, discussion, appointment
deadline|due date, cut-off, time limit, target date
task|job, duty, assignment, chore, responsibility, mission
job|work, task, position, occupation, role, assignment
career|profession, occupation, vocation, job, calling, field
skill|ability, talent, expertise, competence, proficiency, aptitude
ability|capability, skill, talent, capacity, competence, power
knowledge|understanding, awareness, expertise, learning, information, wisdom
quality|standard, grade, caliber, excellence, attribute, characteristic
quantity|amount, number, volume, sum, total, measure
amount|quantity, sum, total, volume, number, figure
size|dimension, magnitude, extent, scale, proportion, volume
area|region, zone, district, field, space, territory
region|area, zone, territory, district, province, sector
country|nation, state, land, homeland, countryside
state|condition, status, nation, situation, province
city center|downtown, town center
home|house, residence, dwelling, household, abode, base
family|household, relatives, kin, clan, relations, lineage
mother|mom, parent, mum, mama
husband|spouse, partner, groom, mate
brother|sibling, colleague, comrade, kinsman
sister|sibling, kinswoman, colleague
student|pupil, learner, scholar, trainee, undergraduate
school|academy, college, institute, institution, faculty
book|volume, publication, text, novel, work, title
story|tale, narrative, account, report, article, plot
word|term, expression, name, phrase, remark, promise
language|tongue, speech, dialect, vocabulary, wording
letter|message, note, correspondence, character, communication
message|communication, note, letter, memo, notice, meaning
note|memo, message, comment, record, remark, reminder
document|file, paper, record, report, certificate, text
file|document, record, folder, archive, dossier
list|inventory, register, catalog, record, roster, index
chart|graph, diagram, table, plot, map
map|chart, plan, layout, diagram, atlas
article|piece, story, report, item, feature, essay
topic|subject, theme, issue, matter, question, point
subject|topic, theme, matter, issue, focus, field
theme|topic, subject, motif, idea, thread
purpose|aim, goal, intention, objective, reason, function
method|technique, approach, procedure, process, way, system
approach|method, technique, way, strategy, manner, style
technique|method, approach, skill, procedure, practice, style
tool|instrument, device, implement, utensil, apparatus, means
machine|device, apparatus, engine, appliance, mechanism, unit
device|gadget, tool, instrument, apparatus, appliance, mechanism
equipment|gear, apparatus, tools, supplies, kit, hardware
material|substance, matter, fabric, stuff, content, resources
resource|asset, supply, means, reserve, source, material
money|cash, funds, currency, capital, finances, wealth
cash|money, currency, funds, notes, coins
capital|funds, money, finance, assets, wealth, investment
payment|fee, charge, settlement, installment, remittance, compensation
fee|charge, cost, price, payment, rate, fare
debt|liability, obligation, arrears, dues, loan
loan|credit, advance, mortgage, borrowing, debt
account|record, report, statement, description, explanation, profile
contract|agreement, deal, arrangement, pact, treaty, bond
agreement|contract, deal, arrangement, understanding, accord, consent
deal|agreement, arrangement, bargain, contract, transaction
offer|proposal, bid, proposition, tender, suggestion, deal
proposal|plan, offer, suggestion, recommendation, bid, scheme
request|appeal, application, demand, petition, plea, inquiry
response|reply, answer, reaction, feedback, acknowledgement
feedback|response, comments, reaction, criticism, input, review
review|assessment, evaluation, analysis, critique, examination, report
comment|remark, observation, statement, note, feedback, opinion
opinion|view, belief, judgment, thought, idea, perspective
belief|conviction, opinion, faith, view, notion, principle
thought|idea, notion, reflection, consideration, opinion, concept
concept|idea, notion, theory, principle, conception, thought
theory|hypothesis, idea, concept, principle, notion, premise
principle|rule, standard, belief, value, doctrine, law
rule|regulation, guideline, law, policy, principle, standard
standard|norm, criterion, benchmark, level, quality, guideline
guide|manual, handbook, guidebook, adviser, leader, instructions
example|instance, case, sample, illustration, model, specimen
sample|example, specimen, instance, model, taste, selection
pattern|design, model, template, arrangement, trend, motif
trend|tendency, movement, direction, pattern, fashion, inclination
change|alteration, modification, shift, transformation, variation, revision
progress|advancement, development, growth, improvement, headway
success|achievement, accomplishment, triumph, victory, prosperity
failure|defeat, collapse, breakdown, loss, flop, shortcoming
mistake|error, fault, slip, blunder, oversight, inaccuracy
error|mistake, fault, slip, blunder, flaw, inaccuracy
fault|defect, flaw, error, mistake, responsibility, blame
risk|danger, hazard, threat, chance, peril, exposure
danger|risk, hazard, threat, peril, menace
threat|danger, menace, risk, warning, hazard
challenge|difficulty, problem, obstacle, test, trial, hurdle
difficulty|problem, challenge, trouble, obstacle, hardship, complication
trouble|difficulty, problem, issue, bother, worry, hassle
solution|answer, resolution, remedy, fix, key, explanation
answer|reply, response, solution, explanation, result
advantage|benefit, edge, gain, asset, upside, strength
disadvantage|drawback, downside, weakness, handicap, limitation
strength|power, force, energy, might, advantage, asset
weakness|flaw, defect, frailty, vulnerability, limitation, shortcoming
limit|boundary, maximum, restriction, threshold, ceiling, cap
range|scope, variety, extent, spectrum, span, selection
scope|range, extent, reach, scale, breadth, span
degree|level, extent, amount, measure, grade, qualification
stage|phase, step, period, point, level, platform
phase|stage, period, step, part, chapter
period|time, phase, term, span, era, interval
future|tomorrow, outlook, hereafter, prospects, destiny
past|history, background, yesterday, former times
present|now, today, current time, gift
beginning|start, origin, outset, opening, launch, onset
start|beginning, outset, onset, launch, opening, commencement
conclusion|end, finish, close, ending, decision, outcome
outcome|result, consequence, effect, conclusion, upshot
impact|effect, influence, impression, consequence, collision
influence|effect, impact, power, sway, authority, control
authority|power, control, command, expert, jurisdiction, influence
responsibility|duty, obligation, accountability, role, task, charge
duty|responsibility, obligation, task, job, role, tax
right|privilege, entitlement, freedom, claim, authority
freedom|liberty, independence, autonomy, latitude, release
security|safety, protection, defense, assurance, stability
safety|security, protection, well-being, shelter
crisis|emergency, disaster, catastrophe, predicament, turning point
emergency|crisis, urgency, disaster, accident
accident|mishap, collision, crash, incident, chance
incident|event, occurrence, episode, happening, case
environment|surroundings, setting, habitat, context, conditions, nature
nature|character, essence, wildlife, environment, kind, temperament
culture|civilization, customs, traditions, society, heritage, arts
tradition|custom, convention, practice, habit, ritual, heritage
custom|tradition, practice, habit, convention, routine
habit|routine, custom, practice, tendency, pattern
behavior|conduct, manner, actions, attitude, demeanor
attitude|outlook, approach, stance, perspective, mindset, view
feeling|emotion, sensation, sense, sentiment, impression, mood
emotion|feeling, sentiment, passion, mood, reaction
mood|temper, humor, state of mind, spirit, atmosphere, feeling
spirit|soul, mood, energy, enthusiasm, attitude, essence
fear|anxiety, dread, terror, alarm, panic, worry
anger|rage, fury, annoyance, irritation, outrage, resentment
joy|happiness, delight, pleasure, glee, elation, bliss
happiness|joy, contentment, delight, pleasure, satisfaction, cheer
pleasure|enjoyment, delight, happiness, satisfaction, joy, gratification
pain|ache, hurt, discomfort, suffering, agony, distress
hope|aspiration, wish, desire, dream, expectation, optimism
dream|aspiration, ambition, goal, vision, fantasy, hope
desire|wish, longing, craving, want, yearning, appetite
trust|confidence, faith, belief, reliance, credence
respect|esteem, regard, admiration, honor, consideration, deference
honor|respect, esteem, integrity, prestige, distinction, privilege
pride|self-respect, dignity, satisfaction, arrogance, honor
peace|calm, tranquility, harmony, quiet, serenity, truce
truth|fact, reality, accuracy, honesty, veracity
reality|fact, truth, actuality, existence, real life
memory|recollection, remembrance, recall, reminiscence, storage
energy|power, vigor, vitality, strength, force, stamina
speed|velocity, pace, rate, quickness, rapidity, haste
distance|space, length, interval, gap, span, range
direction|course, way, route, path, guidance, instruction
road map|plan, roadmap, guide
journey|trip, voyage, travel, expedition, tour, passage
trip|journey, tour, excursion, outing, visit, voyage
visit|call, stay, trip, tour, stopover
travel|journey, trip, tour, voyage, movement
vacation|holiday, break, leave, getaway, time off, trip
holiday|vacation, break, festival, leave, day off, celebration
weather|climate, conditions, forecast, elements
food|meal, nourishment, cuisine, fare, provisions, nutrition
meal|food, dinner, lunch, breakfast, feast, repast
water|liquid, fluid, aqua, rain
fire|blaze, flame, inferno, burning, combustion
animal|creature, beast, being, pet, wildlife
dog|hound, canine, puppy, pup, pooch
cat|feline, kitten, kitty
plant|factory, works, facility, flower, shrub, vegetation
room|chamber, space, area, hall, scope
floor|level, story, ground, base, deck
box|container, case, carton, crate, package, chest
bag|sack, pouch, purse, case, satchel
gift|present, donation, offering, talent, contribution, bonus
prize|award, reward, trophy, honor, medal, winnings
award|prize, honor, reward, trophy, medal, grant
reward|prize, bonus, compensation, payment, recompense, incentive
store|shop, outlet, boutique, supply, stock, warehouse
shop|store, outlet, boutique, retailer, market
brand|label, make, trademark, logo, identity
advertisement|ad, commercial, promotion, notice, poster, publicity
campaign|drive, effort, crusade, push, operation, initiative
audience|viewers, spectators, listeners, public, crowd, readers
crowd|throng, mob, mass, horde, multitude, audience
public|people, community, citizens, society, populace, audience
people|persons, individuals, folk, public, population, humans
population|inhabitants, residents, people, citizens, community, populace
citizen|resident, inhabitant, national, native, voter
partner|associate, colleague, companion, ally, collaborator, spouse
colleague|coworker, associate, peer, partner, teammate, collaborator
boss|manager, supervisor, chief, head, employer, director
owner|proprietor, possessor, holder, landlord, master
author|writer, creator, novelist, originator, composer
artist|painter, creator, designer, performer, craftsman
designer|creator, architect, planner, stylist, artist
engineer|technician, designer, builder, mechanic, architect
user|consumer, customer, client, operator, member
user interface|interface, UI, front end
version|edition, release, variant, form, draft, update
copy|duplicate, replica, reproduction, imitation, edition, transcript
draft|version, outline, sketch, rough copy, plan
summary|overview, synopsis, abstract, recap, outline, digest
overview|summary, outline, synopsis, survey, review
introduction|preface, foreword, opening, preamble, launch, presentation
section|part, segment, portion, division, chapter, unit
chapter|section, part, episode, phase, division
paragraph|passage, section, clause, segment
sentence|statement, phrase, clause, line, judgment
title|name, heading, caption, label, designation, headline
heading|title, header, caption, headline, label
content|material, substance, subject matter, text, contents
text|wording, words, content, script, copy, message
detail-oriented|meticulous, thorough
format|layout, structure, design, arrangement, style, configuration
layout|design, arrangement, format, plan, structure, setup
design|plan, layout, pattern, blueprint, style, scheme
style|manner, fashion, design, mode, approach, flair
color|hue, shade, tint, tone, pigment
colour|hue, shade, tint, tone, pigment
shape|form, figure, outline, structure, configuration, condition
item|object, thing, article, element, entry, piece
element|component, part, factor, ingredient, feature, unit
feature|characteristic, attribute, aspect, quality, element, trait
aspect|feature, facet, side, element, angle, dimension
factor|element, component, cause, influence, consideration, aspect
component|part, element, piece, module, unit, ingredient
unit|component, part, element, module, section, division
structure|framework, construction, organization, arrangement, system, building
framework|structure, system, outline, foundation, skeleton, scheme
foundation|basis, base, groundwork, cornerstone, institution, charity
basis|foundation, grounds, base, premise, principle, footing
base|foundation, bottom, bed, basis, headquarters, core
network|system, web, grid, structure, circuit, connections
connection|link, relationship, association, bond, tie, contact
link|connection, tie, bond, relationship, hyperlink, association
contact|connection, touch, communication, acquaintance, liaison
communication|contact, correspondence, interaction, message, exchange, dialogue
conversation|discussion, talk, chat, dialogue, exchange, discourse
discussion|conversation, debate, talk, dialogue, exchange, deliberation
debate|discussion, argument, dispute, controversy, deliberation
argument|dispute, disagreement, debate, quarrel, case, reasoning
conflict|dispute, clash, disagreement, struggle, friction, war
dispute|argument, disagreement, conflict, quarrel, controversy
approval|consent, permission, endorsement, sanction, acceptance, authorization
permission|consent, approval, authorization, clearance, license, leave
access|entry, admission, entrance, approach, availability, permission
entry|entrance, admission, access, record, item, submission
exit|way out, departure, door, egress, withdrawal
schedule|timetable, agenda, calendar, plan, program, itinerary
agenda|schedule, plan, program, timetable, itinerary, list
calendar|schedule, agenda, timetable, diary, planner
appointment|meeting, engagement, date, booking, job, position
conference|meeting, convention, summit, seminar, symposium, forum
session|meeting, period, sitting, term, hearing
presentation|demonstration, talk, lecture, display, show, speech
speech|address, talk, lecture, presentation, oration, language
lecture|talk, speech, address, lesson, presentation, seminar
lesson|class, session, lecture, tutorial, moral, teaching
course|class, program, route, path, direction, series
training|instruction, education, coaching, teaching, practice, preparation
exam|test, examination, assessment, quiz, evaluation
score|mark, grade, result, points, total, tally
grade|level, rank, mark, score, class, quality
rank|position, grade, level, status, standing, class
status|standing, position, rank, condition, state, prestige
reputation|standing, name, image, prestige, renown, character
character|nature, personality, temperament, figure, role, letter
personality|character, nature, temperament, identity, celebrity
identity|individuality, personality, character, self, name, persona
individual|person, human being, character, soul, someone
someone|somebody, a person, an individual
everyone|everybody, all, each person, all people
nothing|zero, nil, none, naught, emptiness
something|a thing, an item, an object
anything|whatever, any item, something
level-headed|calm, sensible, composed
`;

/** headword -> synonyms (lowercase). */
export const DOC_THESAURUS = (() => {
  const out = {};
  for (const raw of DATA.split('\n')) {
    const line = raw.trim();
    const bar = line.indexOf('|');
    if (bar < 1) continue;
    const head = line.slice(0, bar).trim().toLowerCase();
    const syns = line.slice(bar + 1).split(',').map((s) => s.trim().toLowerCase()).filter((s) => s && s !== head);
    if (!syns.length) continue;
    out[head] = [...new Set([...(out[head] || []), ...syns])];
  }
  return out;
})();

const MAX_RESULTS = 30;

/** Synonyms in `dicts` for exact `w`: its own entries and headwords that list `w`. */
function lookup(w, dicts) {
  const own = [];
  const back = [];
  for (const d of dicts) {
    if (Object.prototype.hasOwnProperty.call(d, w) && Array.isArray(d[w])) own.push(...d[w]);
  }
  for (const d of dicts) {
    for (const [k, list] of Object.entries(d)) {
      if (k !== w && Array.isArray(list) && list.includes(w)) back.push(k);
    }
  }
  return { own, back };
}

/** Candidate base forms for an inflected word (most likely first). */
function baseForms(w) {
  const out = [];
  const add = (s) => { if (s && s.length > 1 && s !== w && !out.includes(s)) out.push(s); };
  const undouble = (s) => (/([b-df-hj-np-tv-z])\1$/.test(s) ? s.slice(0, -1) : null);
  if (w.endsWith('ies') && w.length > 4) add(w.slice(0, -3) + 'y');
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
  if (w.endsWith('ied') && w.length > 4) add(w.slice(0, -3) + 'y');
  if (w.endsWith('ed')) {
    const s = w.slice(0, -2);
    add(s); add(w.slice(0, -1)); add(undouble(s));
  }
  if (w.endsWith('ing') && w.length > 4) {
    const s = w.slice(0, -3);
    add(s); add(s + 'e'); add(undouble(s));
    if (s.endsWith('y')) add(s.slice(0, -1) + 'ie');
  }
  for (const suf of ['est', 'er']) {
    if (w.endsWith(suf) && w.length > suf.length + 2) {
      const s = w.slice(0, -suf.length);
      if (s.endsWith('i')) add(s.slice(0, -1) + 'y');
      add(s); add(s + 'e'); add(undouble(s));
    }
  }
  if (w.endsWith('ily') && w.length > 4) add(w.slice(0, -3) + 'y');
  if (w.endsWith('ly') && w.length > 4) {
    add(w.slice(0, -2));
    add(w.slice(0, -2) + 'e');
    if (w.endsWith('ally')) add(w.slice(0, -4));
  }
  return out;
}

/**
 * Synonyms for `word` from the built-in list plus `extra` (same shape, e.g. the
 * sheet THESAURUS). Case-insensitive; falls back to simple inflection stripping.
 */
export function docSynonyms(word, extra = {}) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) return [];
  const dicts = [DOC_THESAURUS, extra && typeof extra === 'object' ? extra : {}];
  const { own, back } = lookup(w, dicts);
  let found = [...own, ...back];
  // No headword of its own (e.g. "decided", "walking"): use the base form's
  // synonyms first, keeping any reverse matches for the exact word after them.
  if (!own.length) {
    for (const b of baseForms(w)) {
      const base = lookup(b, dicts);
      const syns = [...base.own, ...base.back].filter((s) => s !== b);
      if (syns.length) { found = [...syns, ...back]; break; }
    }
  }
  return [...new Set(found)].filter((s) => s && s !== w).slice(0, MAX_RESULTS);
}
