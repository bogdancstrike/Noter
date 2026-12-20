/**
 * Words too common to say what a page is about, in the languages notes
 * are mostly written in (English, Romanian, French, German, Spanish,
 * Italian, Portuguese, Dutch), lower case. The knowledge base's content
 * relations leave them out (`shared/kbcontent.ts`); words shorter than
 * three letters are left out anyway, so they are not listed.
 *
 * One list for both engines: the Rust one (native/src/kbtext.rs) reads
 * this very file at compile time (`include_str!`), taking the words
 * between the two backticks. Keep it a plain template string: words
 * separated by spaces and new lines, no backtick and no `${`.
 */
export const STOP_WORDS_TEXT = `
the and for are but not you all any can had her was one our out has him his how its may new now old see two way who did get got let put say she too use yes yet
about above after again against also among another because been before being below between both came come could does doing done down during each else even ever every
from further have having here hers herself himself however into itself just last least less like made make many might more most much must myself near need neither never
none nor off often once only other others ought ours ourselves over own same shall should since some still such than that their theirs them themselves then there
these they this those though through thus till under until upon very want well were what whatever when where whether which while whom whose why will with within without
would your yours yourself yourselves etc via per lot lots thing things really quite rather something someone anything nothing everything always sometimes usually
able across actually almost along already although around away back became become becomes behind beside besides beyond cannot certain clearly else elsewhere enough
especially either few first second third fourth fifth however instead later likely mainly maybe meanwhile mostly next onto otherwise perhaps simply soon toward towards
unless unlike whereas whereby wherever whenever whichever whoever yet hence therefore thereby

care cât cum din din dintre după fie fiind fost iar ale alt alta alte altul asupra aceasta aceste acesta acestea acestei acestor acestui acea aceea acel acela acele
acelea acelei acelor acelui acolo acum adică aici aia aiba aibă ai al ale alături are asta astea astfel atât atâta atâtea atâţi atâți atunci au avea avem aveţi aveți
avut azi bine care ceea cel cele celor cei cel cine către cât câte câţi câți când căci cea ceva chiar cum cumva da dacă dar dat de deci deja deoarece departe deşi deși
despre doar două după ele eram este eşti ești eu face fără fi fie fiecare fii fim fiţi fiți foarte fost îi îl îmi împotriva în înainte înaintea încât încă între
întrucât îţi îți lângă le li lor lui mai mult multe mulţi mulți nici niciun nicio noi nostru noastră noştri noștri nouă nu numai oricare orice pentru peste poate
pot prin printre sale sau său sunt suntem sînt sîntem spre sub sus tot toate toţi toți totul tu vă voi vostru voastră voştri voștri vreo vreun şi și sa să ca că
una unde unei unele unor unui unul cea cei ceilalţi ceilalți ăla ăsta ăia ăştia ăștia

les des une dans pour par sur avec sans sous chez mais donc car pas plus moins très tout tous toute toutes cette ces cet son ses leur leurs mon mes ton tes notre nos
votre vos elle elles ils nous vous lui eux qui que quoi dont où quand comme aussi alors ainsi être avoir fait faire été était sont sera ont avait avez avons peut
même autre autres bien encore entre vers depuis pendant avant après selon déjà ici là celle celui ceux celles aux est ni non oui quel quelle quels quelles
chaque plusieurs peu beaucoup trop sinon lorsque puis tandis cela ceci rien

der die das den dem des ein eine einer einem einen eines und oder aber nicht auch auf aus bei mit nach von vor zum zur zu über unter durch für gegen ohne um
ist sind war waren wird werden wurde wurden hat haben hatte hatten kann können muss müssen soll sollen will wollen sich sie ihr ihre ihren ihrem ihrer ihn ihm
wir uns euch mein meine dein deine sein seine unser unsere als wie wenn dass weil denn doch noch schon nur sehr mehr dann dort hier jetzt immer wieder alle alles
jede jeder jedes kein keine keinen dieser diese dieses diesem diesen jener jene man was wer wo wann warum welche welcher welches bis seit zwischen etwas nichts

los las del una unos unas para por con sin sobre entre hasta desde pero como más menos muy todo todos toda todas este esta estos estas ese esa esos esas aquel
aquella sus nos les que qué quien quién cual cuál cuando donde dónde porque también ya hay ser estar está están era fue han había tiene tienen hace puede
mismo otro otra otros otras sólo solo cada algo nada siempre nunca bien sino aunque mientras durante según ante tras

gli della delle dello degli dei del nel nella nelle negli nei sul sulla sulle sugli sui con per tra fra una uno questo questa questi queste quello quella quelli
quelle che chi cui come dove quando perché anche ancora già più meno molto tutto tutti tutta tutte sono essere stato stata era erano hanno avere aveva fatto
fare può possono suo sua suoi sue loro nostro nostra vostro vostra non mai sempre solo ogni qualche niente nulla mentre dopo prima senza sopra sotto verso

uma umas uns dos das pelo pela pelos pelas com sem sobre entre até desde mas como mais menos muito muita muitos muitas todo toda todos todas este esta estes estas
esse essa esses essas aquele aquela aqueles aquelas seu sua seus suas nos que quem qual quando onde porque também ainda já ser estar está estão era foi são tem
têm ter fazer pode podem mesmo outro outra outros outras cada algo nada sempre nunca bem não sim após antes depois durante

het een van dat die niet zijn voor met aan ook als bij dan maar nog wel naar uit door over tot omdat wordt worden werd heeft hebben had kan kunnen moet moeten
zal zullen wil willen deze dit die zij hij wij jullie hun haar hem ons onze mijn jouw uw alle alles iets niets meer veel geen waar wanneer waarom hoe wat wie
`;

/** The stop words as a set (from `STOP_WORDS_TEXT`). */
export const STOP_WORDS: ReadonlySet<string> = new Set(STOP_WORDS_TEXT.split(/\s+/).filter(Boolean));
