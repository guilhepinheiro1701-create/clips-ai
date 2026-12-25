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

/** For the prompts that choose a moment. Kept short: a small local model reads it with every request. */
export const CHAMPION_MOMENTS = `WHAT WINS NOW — from the most viewed clips of seven clipping championships:
- One single moment. Most winners last 12 to 45 seconds, half of them 30 or less. Between a long version and a short one that both make sense, take the short one. Go longer only when every sentence adds something new (money explained, a mystery, a trick shown to the end).
- It opens inside the scene: the first words are already the answer, the provocation or the reaction. No greeting, no question read out slowly, no explaining who is who (the title on screen does that).
- A known name is in it and something happens to them: they lose their temper, answer back, are compared with someone, do what nobody expected, admit something.
- The viewer picks a side or thinks of a friend: a comparison of two idols, a dare, an absurd answer in a game, a thing every group of friends does, money that touches everyone.
- It stops at the peak: the strongest line or the laughter right after it, at most a second later. Nothing after that.`;

/** For the prompts that write the title on screen. The models are real shapes, never facts to copy. */
export const CHAMPION_TITLES = `The titles that win are headlines about a person: [known name] + [strong verb] + [what set it off], and they keep the best words back so one has to watch. 5 to 12 words. Shapes, for the form only (never reuse their names or facts):
- the clash: "FULANO PERDEU A LINHA APÓS SICRANO FALAR ISSO"
- the comparison people argue about: "FULANO FOI MELHOR QUE SICRANO NA SELEÇÃO"
- the feat with its number: "FULANO ACERTOU A CESTA COM O PÉ AOS 53 ANOS"
- the question: "QUEM FOI O PRIMEIRO BRASILEIRO NA CAPA?"
- the number that hurts: "PIX DE R$ 100, RECEBE R$ 80"
- for a joke among friends, how a friend would send it: "POV: seu amigo quer resolver a prova na régua"
Use a name only when the transcript or the context gives it; otherwise say who it is ("o streamer", "o convidado").`;

/** The same, for whoever edits: Claude through the MCP server. */
export const CHAMPION_EDIT = `THE STYLE THAT WINS (most viewed clips of the owner's seven Viewx campaigns, watched on 2026-12-24)
In common, whatever the subject:
- Short: half ran 30 s or less, 14 of 20 at most 45 s. One moment, not a summary.
- Sound and scene from the first frame: someone is already speaking, laughing or doing it. No intro, no fade.
- The context is written, not spoken: a headline on screen from the first to the last frame says who and what, and holds the best words back.
- The picture shows what is being talked about. About two in three use two panels: the person above, the subject below (the plays, the video they react to, the proof), title on the seam in white capitals on a red tag.
- Little decoration: hard cuts, real voices and real laughter, no transitions, almost no effects, and often no music (the clip with 10.9 million views in Podcast 3 Irmãos has none): a bed is felt, never heard over the voice. The one effect that earned its place sat on the punchline (black and white plus a sax).
- It ends dry on the peak: the last strong line or the laughter, no goodbye. It loops well.
By campaign:
- Cris Guedes, Canal Tri, Luquet4 (football talk): layout react, plays of the very player named, 13 to 50 s. Title: name + strong verb + what set it off, or a comparison that splits fans ("NEYMAR FOI MELHOR QUE O RONALDINHO NA SELEÇÃO" drew over a thousand comments). No captions needed when title and voice are clear. Cris Guedes requires kick.com/crisguedes written on the video.
- Luquet4 (jokes): one panel, white bar on top with the joke's title, about 15 s, stop on the laugh.
- Brabox: his reaction and the video he watches, both visible; satisfying, surprising or emotional things; 16 s to 1 min 40. kick.com/brabox must stay written on the video (it sat on the seam or at the bottom, in green and white).
- Os Aculturados: one round of a game or quiz, the absurd answer and the laughter; the show whole in the middle, title above in a friend's words ("esses caras se superam kkkk", "POV: seu amigo..."), 35 to 45 s, short captions.
- Investidor Sardinha: money that touches everyone, a number in the first sentence and on screen in the first 3 s ("PIX DE R$ 100, RECEBE R$ 80"), everyday examples, big captions with the numbers painted, close face, 1 min to 2 min 30 because each sentence adds.
- Lumo: the proof above (the phone, the scene, the car), the person below or the other way round, red title with key words in yellow, 10 to 30 s.
This is what the winners share, not a law: views also depend on who posts. Compare with the owner's own numbers (compare_video_groups) and look again now and then: viewx_query {procedure:"campaigns.getBySlug", input:{slug}} gives each campaign's topClips.`;
