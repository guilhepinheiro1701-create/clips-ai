/**
 * What the clips that win have in common, for every AI that finds, ranks,
 * names or cuts clips.
 *
 * Measured on 2026-12-24 on the seven Viewx championships the owner plays
 * (Lumo, Luquet4, Brabox, Canal Tri, Os Aculturados, Investidor Sardinha,
 * Cris Guedes): the most viewed clips of each, one of each watched from start
 * to end, 23 pictures looked at and 20 lengths read. Half ran 30 seconds
 * or less and 14 of 20 at most 45. 19 of 23 carried a written title in the
 * picture; about two in three showed two panels, the person above and the
 * subject below. Numbers and links: docs/AGENT_HANDOFF.md, entry 38.
 *
 * To measure again: viewx_query campaigns.getBySlug {slug} answers with the
 * campaign's `topClips`.
 */

import { STRANGER_TITLE } from './stranger';

/** For the prompts that choose a moment. Kept short: a small local model reads it with every request. */
export const CHAMPION_MOMENTS = `WHAT WINS NOW — from the most viewed clips of seven clipping championships:
- One single moment. Most winners last 12 to 45 seconds, half of them 30 or less. Between a long version and a short one that both make sense, take the short one. Go longer only when every sentence adds something new (money explained, a mystery, a trick shown to the end).
- It opens inside the scene: the first words are already the answer, the provocation or the reaction. No greeting, no question read out slowly, no explaining who is who (the title on screen does that).
- A name everybody knows is in it, or a subject everybody lives, and something happens: someone loses their temper, answers back, is compared with another, does what nobody expected, admits something.
- The viewer picks a side or thinks of a friend: a comparison of two idols, a dare, an absurd answer in a game, a thing every group of friends does, money that touches everyone.
- Question and answer is the easiest opening to understand: the host's short question, then the answer. Keep the question when it is one short sentence that names the subject; otherwise start on the answer.
- It makes one FEEL something at once: anger, envy, fear, pride, desire, tenderness, second-hand shame, a belly laugh. Curiosity holds a story, feeling makes it travel. If you cannot name the feeling, leave it.
- Someone would send it to a friend, a parent or a partner: a clip received from a person one trusts is watched to the end, so sending counts more than a comment, and a comment more than a like.
- It stops at the peak: the strongest line or the laughter right after it, at most a second later. Nothing after that.`;

/** For the prompts that write the title on screen. The models are real shapes, never facts to copy. */
export const CHAMPION_TITLES = `${STRANGER_TITLE}
The titles that win are headlines: [who, as a stranger would call them, or a name everybody knows] + [strong verb] + [what set it off], and they keep the best words back so one has to watch. 5 to 12 words. Shapes, for the form only (never reuse their names or facts):
- the clash: "FULANO PERDEU A LINHA APÓS SICRANO FALAR ISSO"
- the comparison people argue about: "FULANO FOI MELHOR QUE SICRANO NA SELEÇÃO"
- the feat with its number: "FULANO ACERTOU A CESTA COM O PÉ AOS 53 ANOS"
- the question: "QUEM FOI O PRIMEIRO BRASILEIRO NA CAPA?"
- the number that hurts: "PIX DE R$ 100, RECEBE R$ 80"
- for a joke among friends, how a friend would send it: "POV: seu amigo quer resolver a prova na régua"
Use a name only when the transcript or the context gives it.`;

/** For the prompts that write the text of a post. */
export const CHAMPION_POSTS = `HOW THE MOST VIEWED POSTS ARE WRITTEN (53 clips of 1 to 41 million views):
- Like a friend sending the video, not like an announcer: "Paquetá mandou a real!", "Quem é mais forte? 🤔", "ai se quebra o amigo kkkk", "Ninguém acreditou na força dela...". Sentence case, one word in capitals at most, one emoji at the end at most (😂 😱 🔥 🤔 😢).
- One person or one event, said by name, and the payoff held back. A question people argue about works as well as a statement.
- The description is ONE short line, 2 to 12 words. Never a summary of the clip, never "neste vídeo", never "topics".
- Hashtags: 2 to 5, all about THIS clip: the campaign's tag first, then the names of the people and the thing talked about (#neymar #paqueta, #lula #politica, #padrefabiomarinho). No English filler (#clips #tips #entertainment #success) and at most one feed tag (#fyp or #viral).
These are shapes, for the form only: never reuse their names, facts or sentences.`;

/** The same, for whoever edits: Claude through the MCP server. */
export const CHAMPION_EDIT = `THE STYLE THAT WINS (most viewed clips of the owner's seven Viewx campaigns, watched on 2026-12-24)
In common, whatever the subject:
- Short: half ran 30 s or less, 14 of 20 at most 45 s. One moment, not a summary.
- Sound and scene from the first frame: someone is already speaking, laughing or doing it. No intro, no fade.
- The context is written, not spoken: a headline on screen from the first to the last frame says who and what, and holds the best words back.
- The picture shows what is being talked about. About two in three use two panels: the person above, the subject below (the plays, the video they react to, the proof), title on the seam in white capitals on a red tag.
- Little decoration: hard cuts, real voices and real laughter, no transitions, almost no effects, and often no music (the clip with 10.9 million views in Podcast 3 Irmãos has none): a bed is felt, never heard over the voice. The one effect that earned its place sat on the punchline (black and white plus a sax).
- Choose the opening before the clip: while reading the transcript, mark the sentences a clip could start on, then build each clip from one of them. A subject with no such sentence is dropped, however good its middle.
- Never deliver point A to point B untouched: go through the middle and cut every stretch where nobody says or does anything new. A question asked twice stays once. Keep a silence only when it is the joke (the look before the answer). A good hook on a slow middle keeps 5 seconds of a minute.
- Order is yours to change: when the strongest line comes late, put it first (up to 5 s, understood on its own), then tell the story and close on the reveal. The value or the result opens; the reason comes after.
- The seconds after the payoff cost the most: 4 s of leftover on a 17 s clip is a fifth of its watch time. Take out silence before an action, a stuttered first sentence, a repeated phrase, a donation being read out, any freeze.
- One thing to look at: captions near the mouth, one headline, no big logo (it reads as an ad), no split screen where both halves ask for attention. Text always has an outline or a shadow. Same title style, font and colours in every clip of an account, so people recognise it.
- The headline carries the feeling, not only the name: "a maior vergonha alheia que ele já passou" held people who had never heard of him, and the same clip without it died. One sentence, big, two lines at most, one colour scheme, on screen long enough to be read twice. Do not start on footage only fans of a game or a sport can read; start on what is said or done to someone.
- Do not land on exactly 60 seconds: it is the length everybody posts for the TikTok programme. 20 to 45 s, or a story that deserves 1:10 and more.
- The ending gives what the opening promised, or better, something nobody expected: surprise is what gets sent to a friend.
- It ends dry on the peak: the last strong line or the laughter, no goodbye. It loops well.
Post text, per network (campaign tag and @ are always kept):
- YouTube: title of 3 to 12 words in a friend's voice, then 1 to 3 hashtags IN the title, the campaign's first ("Paquetá mandou a real! #campanha #neymar #paqueta"). Description empty or one line.
- TikTok: the same line as caption, 3 to 5 hashtags about the subject. For a long explanation (60 s and more) one or two sentences more, and who is speaking.
- Instagram and Facebook: caption of 2 to 8 words, sometimes a question, 1 to 5 hashtags at the end.
- Tags people search, read on 2026-12-26 from 531 recent videos of 11 clippers of the same campaigns: the name of who is on screen beats any general tag. Against each channel's usual: #debate 6.7x, #treta 3.4x, #ucrania 2.7x, #catolicos 2.4x, #guerra 2x. #fyp made no difference (0.95x). Use one only when the clip is about it. get_rival_patterns has today's.
- Poll: give every clip people can take sides on a "poll" of 2 to 4 short options and end the caption on its question ("Quem foi maior?", options Salah / Eto'o). The question is about what was just seen. No poll on a death, an illness or a crime with victims, nor where the options would give the ending away.
- submit_for_review puts the tags in this order and into the YouTube title for you; write good names, not generic tags.
Pictures: show the very person, place or thing being named, at the moment it is named; two shots of the right thing beat ten of stock. Stock footage of an anonymous church, city, laptop or crowd is what makes a clip look generic: leave the speaker's face full screen instead. Order of choice: footage of the same event or person, a real photo of them, the document, message or headline being discussed (its text readable), a simple card with the number or the name. For photos with a free licence use Wikimedia Commons or a public archive, read the licence on the file's own page and put the author in the caption (a 2.3 million view clip of Podcast 3 Irmãos does this).
Music: of the 18 most viewed Reels, 15 carry the clip's own audio (which may hold a bed already mixed in) and two a famous phonk or funk beat. set_music {mood:"beat"} gives trap and rap beats; for a famous phonk the owner adds it inside the app when posting.
By campaign:
- Cris Guedes, Canal Tri, Luquet4 (football talk): layout react, plays of the very player named, 13 to 50 s. Title: name + strong verb + what set it off, or a comparison that splits fans ("NEYMAR FOI MELHOR QUE O RONALDINHO NA SELEÇÃO" drew over a thousand comments). No captions needed when title and voice are clear. Cris Guedes requires kick.com/crisguedes written on the video.
- Luquet4 (jokes): one panel, white bar on top with the joke's title, about 15 s, stop on the laugh.
- Brabox: his reaction and the video he watches, both visible; satisfying, surprising or emotional things; 16 s to 1 min 40. kick.com/brabox must stay written on the video (it sat on the seam or at the bottom, in green and white).
- Os Aculturados: one round of a game or quiz, the absurd answer and the laughter; the show whole in the middle, title above in a friend's words ("esses caras se superam kkkk", "POV: seu amigo..."), 35 to 45 s, short captions.
- Investidor Sardinha: money that touches everyone, a number in the first sentence and on screen in the first 3 s ("PIX DE R$ 100, RECEBE R$ 80"), everyday examples, big captions with the numbers painted, close face, 1 min to 2 min 30 because each sentence adds.
- Lumo: the proof above (the phone, the scene, the car), the person below or the other way round, red title with key words in yellow, 10 to 30 s.
This is what the winners share, not a law: views also depend on who posts. Compare with the owner's own numbers (compare_video_groups) and look again now and then: viewx_query {procedure:"campaigns.getBySlug", input:{slug}} gives each campaign's topClips.`;
