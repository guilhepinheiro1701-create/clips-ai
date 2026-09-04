/**
 * The DEMO MODE script.
 *
 * These lines stand in for a real transcript when no transcription API is
 * configured. They are written to exercise every scoring factor — strong hooks,
 * emotional peaks, topic shifts, payoffs, and deliberately weak passages — so
 * that a demo run produces a realistic spread of virality scores rather than a
 * flat list. The scorer is not told which is which.
 */
export interface DemoScriptLine {
  text: string;
}

export const DEMO_SCRIPT_LINES: DemoScriptLine[] = [
  { text: 'Nobody tells you this about building a product, and it cost me two years to figure it out.' },
  { text: 'When I started, I was completely convinced that the hardest part would be the engineering.' },
  { text: 'I spent eleven months writing code before a single person outside my apartment saw it.' },
  { text: 'And then we launched, and forty-one people signed up. Forty-one.' },
  { text: 'That number broke something in me, honestly. I remember just sitting there staring at the dashboard.' },
  { text: 'But here is the part that actually matters, and it is the opposite of what everyone told me.' },
  { text: 'The product was fine. The product was genuinely good. That was never the problem.' },
  { text: 'The problem was that I had never once asked anybody what they were actually struggling with.' },
  { text: 'So the lesson is brutal but simple: talk to twenty people before you write twenty lines of code.' },
  { text: 'Now, let me talk about something completely different, because this changed how I hire.' },
  { text: 'Most people run interviews like an exam. You ask a question, they perform, you grade them.' },
  { text: 'Research from a study of over nine hundred hiring decisions found that unstructured interviews predict performance about as well as a coin flip.' },
  { text: 'A coin flip. That is what most companies are doing with the most expensive decision they make.' },
  { text: 'So we replaced the whole thing with a paid three-hour work session on a real problem.' },
  { text: 'Our first-year retention went from about sixty percent to ninety-four percent.' },
  { text: 'And the surprising part was that candidates preferred it, even the ones we did not hire.' },
  { text: 'They told us it was the first time an interview had felt like the actual job.' },
  { text: 'Which brings me to the thing I get asked about the most, which is pricing.' },
  { text: 'Everybody wants a formula. There is no formula. There is only a series of experiments you are too scared to run.' },
  { text: 'We raised our price four times in eighteen months, and every single time I was certain it would kill us.' },
  { text: 'Revenue went up every time. Churn did not move. Not once.' },
  { text: 'What actually changed was the kind of customer we attracted, and that was worth more than the money.' },
  { text: 'Um, so, yeah, I think, you know, there was also some other stuff we tried around that time.' },
  { text: 'Anyway, the point is that the price is a signal, not a number.' },
  { text: 'If I could tell my younger self one thing, it would be this: your taste will always outrun your ability, and that gap is not failure, it is the whole job.' },
  { text: 'Most people quit inside that gap. The ones who make it just stayed in it longer than was comfortable.' },
  { text: 'And that is really the only advice I trust anymore.' },
  { text: 'So if you take one thing from this conversation, let it be that the boring, unglamorous work of talking to people is the entire game.' },
  { text: 'Everything else is decoration.' },
  { text: 'Thanks for having me, this was genuinely a lot of fun.' },
];
