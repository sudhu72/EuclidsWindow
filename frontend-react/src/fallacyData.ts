// The fallacy field guide: everyday arguments that sound convincing but
// don't follow, each with its logical shape, why it fails (tied to the formal
// logic taught elsewhere in the Logic Lab), an example of the kind met in
// news, advertising, debates and forwarded messages, and a fair way to reply.
// The examples are invented and name no real person or group.

export type Family = "relevance" | "evidence" | "cause" | "form" | "language";

export interface Fallacy {
  id: string;
  name: string;
  also?: string;
  family: Family;
  /** The argument's shape, in symbols or brackets. */
  shape: string;
  /** Why the conclusion doesn't follow. */
  why: string;
  example: string;
  /** A fair, calm reply: names the gap without attacking the person. */
  respond: string;
  /** Concept-graph id of the mathematics behind it, when there is one. */
  concept?: string;
}

export const FAMILIES: Record<Family, { label: string; blurb: string }> = {
  relevance: { label: "Off the point", blurb: "The reason given has nothing to do with whether the claim is true." },
  evidence: { label: "Weak evidence", blurb: "The evidence is real but far too thin, or chosen, to carry the conclusion." },
  cause: { label: "Cause and chance", blurb: "Mistakes about what causes what, and about how likely things are." },
  form: { label: "Broken form", blurb: "The logical shape itself is invalid: true premises can give a false conclusion." },
  language: { label: "Slippery words", blurb: "The argument works only because a word or question is loaded or shifts its meaning." },
};

export const FALLACIES: Fallacy[] = [
  {
    id: "ad_hominem", name: "Attacking the person", also: "ad hominem", family: "relevance",
    shape: "X says P. X is a bad person (or young, or an outsider). So P is false.",
    why: "Whether P is true depends on the evidence for P, not on who said it. A liar can say something true; a saint can be mistaken.",
    example: "“Why listen to her views on the new bus routes? She doesn't even own a car.”",
    respond: "“That may be true of her, but what about the routes themselves? Which part of her proposal do you think is wrong?”",
  },
  {
    id: "straw_man", name: "Straw man", family: "relevance",
    shape: "A claims P. B restates it as a weaker, extreme P′. B refutes P′ and says A is wrong.",
    why: "Refuting P′ says nothing about P. The argument is valid only about a claim nobody made.",
    example: "Parent: “Children should have less homework on weekends.” Reply: “So you want them to never study and fail their exams?”",
    respond: "“That isn't what I said. My claim is narrower: less homework on weekends. Can we talk about that?”",
  },
  {
    id: "whataboutism", name: "Whataboutism", also: "tu quoque, “you too”", family: "relevance",
    shape: "You say A did wrong. But B (or you) did something wrong too. So A's wrong doesn't count.",
    why: "Two wrongs are two separate claims. Another person's fault doesn't make this one less true.",
    example: "“You say our team cheated in the tournament? Their team cheated last year!”",
    respond: "“Both can be worth looking at. Right now, did our team break the rule or not?”",
  },
  {
    id: "appeal_to_authority", name: "Misplaced authority", also: "appeal to authority", family: "relevance",
    shape: "A famous or powerful person says P. So P is true.",
    why: "Expert testimony is evidence only within the expert's field. A film star on vaccines, or a cricketer on investments, is outside it.",
    example: "“This cooking oil must be healthiest: the country's biggest film star uses it.”",
    respond: "“They may be sincere, but are they an expert on nutrition? What do the studies say?”",
  },
  {
    id: "bandwagon", name: "Bandwagon", also: "appeal to popularity", family: "relevance",
    shape: "Most people believe (or buy) P. So P is true (or good).",
    why: "Popularity measures how many hold a belief, not whether it is true. Many people once believed the Sun went round the Earth.",
    example: "“Ten crore people have downloaded this app, so its stock tips must work.”",
    respond: "“Lots of downloads shows it's popular. Is there any record of how its tips actually performed?”",
  },
  {
    id: "appeal_to_emotion", name: "Appeal to fear or pity", family: "relevance",
    shape: "Believing not-P would be frightening (or sad). So P.",
    why: "How a conclusion makes us feel is not evidence that it is true. Feelings can be a reason to check carefully, not a reason to accept.",
    example: "A forwarded message: “Share this with ten people or something terrible will happen to your family.”",
    respond: "“That's frightening, but what evidence is there that sharing a message changes anything?”",
  },
  {
    id: "appeal_to_tradition", name: "Appeal to tradition", family: "relevance",
    shape: "We have always done X. So X is right (or best).",
    why: "Age shows a practice has lasted, not that it is correct or still the best choice. Some traditions are good; the age alone doesn't decide it.",
    example: "“Our school has always ranked students by marks in one exam, so that must be the fairest way.”",
    respond: "“It has lasted, which may mean something. What does it do well, and is there anything it does badly?”",
  },
  {
    id: "hasty_generalisation", name: "Hasty generalisation", family: "evidence", concept: "sampling_methods",
    shape: "A few cases are A. So all (or most) cases are A.",
    why: "A small or unusual sample can't stand for the whole population. Statistics asks how large and how representative a sample must be before it says anything.",
    example: "“I met two rude shopkeepers in that city. People there are rude.”",
    respond: "“Two people out of millions is a very small sample. Would you judge your own city by two people?”",
  },
  {
    id: "cherry_picking", name: "Cherry-picking", also: "suppressed evidence", family: "evidence", concept: "statistics",
    shape: "Show only the cases that support P; leave out the ones that don't.",
    why: "The evidence shown may be true, but the conclusion depends on the whole picture. A selection made to persuade is not a fair sample.",
    example: "A coaching centre's poster shows its five toppers, but not how many of its 2,000 students cleared the exam.",
    respond: "“Those results are impressive. What fraction of all your students got through?”",
  },
  {
    id: "anecdote", name: "Anecdote over evidence", family: "evidence", concept: "statistics",
    shape: "One vivid story: X happened to someone. So X is generally true.",
    why: "A single story can be true and still be the exception. A claim about what usually happens needs counts, not stories.",
    example: "“My grandfather smoked every day and lived to 95, so smoking can't be that harmful.”",
    respond: "“I'm glad he lived so long. Large studies follow thousands of people. What do they show?”",
  },
  {
    id: "survivorship", name: "Survivorship bias", family: "evidence", concept: "sampling_methods",
    shape: "Look only at those who succeeded (survived); conclude what made them succeed.",
    why: "The failures who did the same things are missing from the sample, so the comparison that would test the claim can't be made.",
    example: "“All these billionaires dropped out of college, so dropping out helps you succeed.”",
    respond: "“How many people dropped out and did not become rich? We only hear about the few who did.”",
  },
  {
    id: "misleading_statistic", name: "Misleading numbers", also: "relative vs absolute risk", family: "evidence", concept: "probability",
    shape: "Report a change as a percentage of a tiny base, or without the base at all.",
    why: "“Risk doubled” from 1 in 10,000 to 2 in 10,000 is a 100% relative rise but a 0.01-point absolute rise. Both numbers are true; only together are they honest.",
    example: "Headline: “Eating this snack raises your risk by 50%!” The study found 3 cases per 10,000 people instead of 2.",
    respond: "“Fifty percent of what? How many people out of how many were affected, with and without it?”",
  },
  {
    id: "post_hoc", name: "After, therefore because", also: "post hoc ergo propter hoc", family: "cause", concept: "causal_inference",
    shape: "A happened, then B happened. So A caused B.",
    why: "Coming first is necessary for a cause but nowhere near enough. Countless things happen before any event; a fair test compares with what happens without A.",
    example: "“I wore my lucky shirt and India won. The shirt works.”",
    respond: "“Did India also win on days you didn't wear it? We would need to compare.”",
  },
  {
    id: "correlation_causation", name: "Correlation as cause", family: "cause", concept: "correlation",
    shape: "A and B rise and fall together. So A causes B.",
    why: "A correlation can come from B causing A, from a third factor causing both, or from chance. Only a controlled comparison or a known mechanism can tell them apart.",
    example: "“Districts with more hospitals have more deaths, so hospitals are dangerous.” (Bigger districts have more of both.)",
    respond: "“Could something else explain both? For example, bigger towns having more hospitals and more people.”",
  },
  {
    id: "gamblers_fallacy", name: "Gambler's fallacy", family: "cause", concept: "probability",
    shape: "Independent event E hasn't happened lately. So E is “due”.",
    why: "For independent events the chance is the same every time; a coin has no memory. Past results don't change the next toss.",
    example: "“Red has come up six times in a row, so black is bound to come next.”",
    respond: "“Each spin is independent, so black is exactly as likely as it was before the six reds.”",
  },
  {
    id: "base_rate", name: "Ignoring the base rate", family: "cause", concept: "bayes_theorem",
    shape: "A test is 99% accurate and says yes. So it is 99% likely to be true.",
    why: "If the condition is rare, most positive results can still be false alarms. Bayes' theorem combines the test's accuracy with how common the condition is.",
    example: "A disease affects 1 in 1,000 people; a 99%-accurate test says you have it. The real chance is only about 9%.",
    respond: "“How common is it to begin with? With a rare condition, even a good test gives many false positives.”",
  },
  {
    id: "slippery_slope", name: "Slippery slope", family: "cause",
    shape: "If A, then B; if B, then C; … so eventually disaster Z. So not A.",
    why: "Each step needs its own evidence, and the chances multiply: even ten steps that are each 80% likely give only about an 11% chance of reaching Z.",
    example: "“If we let students use calculators in Class 8, next they'll stop learning tables, then they'll fail maths, and then they'll never get jobs.”",
    respond: "“Which of those steps is likely? Each one would have to happen for the last one to follow.”",
  },
  {
    id: "affirming_consequent", name: "Affirming the consequent", family: "form", concept: "propositional_logic",
    shape: "If P then Q. Q. So P.",
    why: "Invalid: Q may be true for some other reason. In a truth table there is a row with P false and Q true where both premises hold and the conclusion fails.",
    example: "“If it rained, the road is wet. The road is wet. So it rained.” (A water tanker may have passed.)",
    respond: "“That would explain it, but is it the only thing that could? What else makes the road wet?”",
  },
  {
    id: "denying_antecedent", name: "Denying the antecedent", family: "form", concept: "propositional_logic",
    shape: "If P then Q. Not P. So not Q.",
    why: "Invalid: Q may come about some other way. The same truth-table row (P false, Q true) is a counterexample.",
    example: "“If you study at that institute, you'll get a good rank. You didn't, so you won't get a good rank.”",
    respond: "“That institute may be one way to a good rank. Is it the only way?”",
  },
  {
    id: "false_dilemma", name: "False dilemma", also: "either/or", family: "form", concept: "propositional_logic",
    shape: "Either A or B. Not A. So B. (But C, D … were possible too.)",
    why: "The disjunctive syllogism is valid only when “A or B” is really true. Leaving out other options makes the first premise false.",
    example: "“Either you support this flyover or you don't care about traffic.”",
    respond: "“There may be other options: better buses, a different route. Must it be one of only these two?”",
  },
  {
    id: "begging_question", name: "Circular reasoning", also: "begging the question", family: "form", concept: "mathematical_logic",
    shape: "P, because P (said in other words).",
    why: "The conclusion is assumed in a premise, so nothing has been shown. Euclid's rule in the proof checker is the same: a step may not rest on what it is trying to prove.",
    example: "“This news channel is trustworthy because it says it only reports the truth.”",
    respond: "“That's what we're trying to find out. Is there a reason from outside the channel itself?”",
  },
  {
    id: "composition", name: "Composition and division", family: "form", concept: "mathematical_logic",
    shape: "Every part has property X, so the whole has X (or the reverse).",
    why: "Properties don't always pass between parts and wholes. Each player can be excellent and the team still play badly together.",
    example: "“Every ingredient in this dish is healthy, so the whole dish must be healthy.” (Fried in a lot of oil?)",
    respond: "“The parts may be fine. Does the property really carry over to the whole here?”",
  },
  {
    id: "equivocation", name: "Equivocation", family: "language",
    shape: "A word means one thing in a premise and another in the conclusion.",
    why: "The argument looks valid only because one word is doing two jobs. Pin each word to one meaning and the chain breaks.",
    example: "“Evolution is only a theory, and a theory is just a guess.” (In science, a theory is a well-tested explanation.)",
    respond: "“Which meaning of that word do you mean? In science it means something different from a guess.”",
  },
  {
    id: "loaded_question", name: "Loaded question", family: "language",
    shape: "A question that assumes a disputed claim, so any direct answer accepts it.",
    why: "The hidden premise is never argued for. Answering yes or no grants it.",
    example: "“Have you stopped wasting time on video games?”",
    respond: "“That question assumes I was wasting time. I'd answer that part first.”",
  },
  {
    id: "no_true_scotsman", name: "Moving the goalposts", also: "no true Scotsman", family: "language",
    shape: "All X are Y. Here is an X that isn't Y. Then it isn't a “real” X.",
    why: "Redefining X after each counterexample makes the claim impossible to test, so it no longer says anything.",
    example: "“No true cricket fan would miss a match.” “I'm a fan and I missed one.” “Then you're not a true fan.”",
    respond: "“If any counterexample doesn't count, what evidence could ever show the claim was wrong?”",
  },
];

/** Spot-the-fallacy practice: one passage, the fallacy it commits, and three
 *  plausible wrong choices. The explanation names the giveaway. */
export interface SpotItem {
  id: string;
  passage: string;
  answer: string;
  options: string[];
  explain: string;
}

export const SPOT: SpotItem[] = [
  { id: "s1", passage: "“Ravi's argument for a longer lunch break is rubbish. He failed his chemistry exam last year.”", answer: "ad_hominem",
    options: ["ad_hominem", "post_hoc", "bandwagon", "equivocation"], explain: "Ravi's exam result has nothing to do with whether a longer lunch break is a good idea." },
  { id: "s2", passage: "“My cousin used this hair oil and her hair grew thicker within a month. It works for everyone.”", answer: "anecdote",
    options: ["anecdote", "appeal_to_tradition", "false_dilemma", "loaded_question"], explain: "One person's story is offered as proof of what happens to everyone." },
  { id: "s3", passage: "“Since the new principal arrived, our school's results improved. She is clearly the reason.”", answer: "post_hoc",
    options: ["post_hoc", "straw_man", "composition", "bandwagon"], explain: "The improvement came after she arrived, but many other things changed too; nothing has been compared." },
  { id: "s4", passage: "“Either we ban all phones in school or students will never concentrate again.”", answer: "false_dilemma",
    options: ["false_dilemma", "slippery_slope", "ad_hominem", "cherry_picking"], explain: "Only two options are offered; limits on phone use, or phone-free lessons, are ignored." },
  { id: "s5", passage: "“The last five babies born in this hospital were girls, so the next one is almost certainly a boy.”", answer: "gamblers_fallacy",
    options: ["gamblers_fallacy", "hasty_generalisation", "post_hoc", "base_rate"], explain: "Each birth is independent; the previous five don't change the chance for the next." },
  { id: "s6", passage: "Neighbour: “We should fix the potholes on our street.” Reply: “So you think the council should spend all its money on your street and nothing on schools?”", answer: "straw_man",
    options: ["straw_man", "whataboutism", "loaded_question", "appeal_to_emotion"], explain: "Fixing potholes is restated as spending everything on one street, which is far easier to knock down." },
  { id: "s7", passage: "“If you allow one late submission, soon everyone will submit late, deadlines will mean nothing, and the whole course will collapse.”", answer: "slippery_slope",
    options: ["slippery_slope", "false_dilemma", "post_hoc", "appeal_to_tradition"], explain: "A chain of increasingly unlikely steps is presented as certain, with no evidence for each link." },
  { id: "s8", passage: "“Ice-cream sales and drowning both rise in the same months, so ice-cream causes drowning.”", answer: "correlation_causation",
    options: ["correlation_causation", "post_hoc", "anecdote", "composition"], explain: "Hot weather drives both: more ice-cream and more swimming. They move together without one causing the other." },
  { id: "s9", passage: "“This is the best phone on the market. Everybody in my class is buying it.”", answer: "bandwagon",
    options: ["bandwagon", "appeal_to_authority", "hasty_generalisation", "anecdote"], explain: "How many people buy it is offered instead of any comparison of the phones themselves." },
  { id: "s10", passage: "A test for a rare condition (1 in 5,000 people) is 99% accurate. “It came back positive, so I'm 99% sure to have it.”", answer: "base_rate",
    options: ["base_rate", "gamblers_fallacy", "misleading_statistic", "anecdote"], explain: "With a rare condition, false positives outnumber true ones; the real chance here is about 2%." },
  { id: "s11", passage: "“If the bridge were unsafe, there would be cracks. There are cracks. So the bridge is unsafe.”", answer: "affirming_consequent",
    options: ["affirming_consequent", "denying_antecedent", "begging_question", "false_dilemma"], explain: "If P then Q; Q; so P. Cracks can appear in a safe bridge too; the form is invalid." },
  { id: "s12", passage: "“If you eat breakfast, you'll do well in the test. You didn't eat breakfast, so you'll do badly.”", answer: "denying_antecedent",
    options: ["denying_antecedent", "affirming_consequent", "post_hoc", "slippery_slope"], explain: "If P then Q; not P; so not Q. Doing well can come about in other ways." },
  { id: "s13", passage: "“This textbook is accurate because everything written in it is correct.”", answer: "begging_question",
    options: ["begging_question", "equivocation", "appeal_to_authority", "bandwagon"], explain: "“Accurate” and “everything is correct” are the same claim; the conclusion is the premise." },
  { id: "s14", passage: "“Each member of this committee is very intelligent, so the committee will make wise decisions.”", answer: "composition",
    options: ["composition", "hasty_generalisation", "appeal_to_authority", "bandwagon"], explain: "A property of the parts (intelligent members) is assumed to belong to the whole (the committee's decisions)." },
  { id: "s15", passage: "“The sign said ‘Fine for parking here’, so it's fine to park here.”", answer: "equivocation",
    options: ["equivocation", "loaded_question", "begging_question", "straw_man"], explain: "“Fine” means a penalty on the sign and “all right” in the conclusion." },
  { id: "s16", passage: "Interviewer: “Why did your company hide the safety report?”", answer: "loaded_question",
    options: ["loaded_question", "ad_hominem", "straw_man", "begging_question"], explain: "The question assumes the report was hidden; any direct answer accepts that." },
  { id: "s17", passage: "“A famous actor says this tonic boosts immunity, so it must.”", answer: "appeal_to_authority",
    options: ["appeal_to_authority", "bandwagon", "anecdote", "appeal_to_emotion"], explain: "The actor's fame says nothing about their knowledge of medicine." },
  { id: "s18", passage: "“Our village has always sown on the same date every year, so it must still be the best date, even though the rains now come later.”", answer: "appeal_to_tradition",
    options: ["appeal_to_tradition", "bandwagon", "appeal_to_authority", "post_hoc"], explain: "That the practice is old is given as the only reason it is best, even when the conditions it was suited to have changed." },
  { id: "s19", passage: "“The council says our factory pollutes the river? The town next door pollutes far more!”", answer: "whataboutism",
    options: ["whataboutism", "straw_man", "ad_hominem", "false_dilemma"], explain: "Pointing to the other town doesn't answer whether this factory pollutes." },
  { id: "s20", passage: "“Forward this to everyone you love. People who ignored it lost their jobs within a week.”", answer: "appeal_to_emotion",
    options: ["appeal_to_emotion", "anecdote", "post_hoc", "bandwagon"], explain: "Fear is used in place of any evidence that forwarding a message changes anything." },
  { id: "s21", passage: "An investment scheme's leaflet lists twelve members who doubled their money, and nothing about the others.", answer: "cherry_picking",
    options: ["cherry_picking", "survivorship", "anecdote", "bandwagon"], explain: "Only favourable cases are shown; the results of all the other members are left out." },
  { id: "s22", passage: "“Old buildings were built better than today's. Look how many 200-year-old buildings are still standing.”", answer: "survivorship",
    options: ["survivorship", "appeal_to_tradition", "hasty_generalisation", "post_hoc"], explain: "Only the old buildings that survived are seen; the many badly built ones fell down long ago." },
  { id: "s23", passage: "“I visited that state for two days and it rained both days. It's always raining there.”", answer: "hasty_generalisation",
    options: ["hasty_generalisation", "anecdote", "gamblers_fallacy", "composition"], explain: "Two days' weather is far too small a sample for a claim about the whole year." },
  { id: "s24", passage: "Headline: “Crime triples in quiet village!” The village had 1 theft last year and 3 this year.", answer: "misleading_statistic",
    options: ["misleading_statistic", "cherry_picking", "post_hoc", "appeal_to_emotion"], explain: "Tripling sounds alarming, but it is a change from 1 to 3 cases; the base is tiny." },
  { id: "s25", passage: "“No real scientist doubts this result.” “Here's a professor of physics who does.” “Then she isn't a real scientist.”", answer: "no_true_scotsman",
    options: ["no_true_scotsman", "ad_hominem", "appeal_to_authority", "begging_question"], explain: "The definition of “real scientist” is changed to exclude the counterexample." },
  { id: "s26", passage: "“The film was a huge hit, so it must be a good film.”", answer: "bandwagon",
    options: ["bandwagon", "composition", "anecdote", "appeal_to_authority"], explain: "Popularity is taken as proof of quality." },
  { id: "s27", passage: "“After the town installed mobile towers, more people got headaches. The towers are causing them.”", answer: "post_hoc",
    options: ["post_hoc", "correlation_causation", "anecdote", "slippery_slope"], explain: "The headaches were noticed after the towers went up; nothing compares towns with and without towers." },
  { id: "s28", passage: "“Students who have tuition get lower marks than those who don't, so tuition makes you do worse.”", answer: "correlation_causation",
    options: ["correlation_causation", "post_hoc", "hasty_generalisation", "cherry_picking"], explain: "Students who are struggling are more likely to take tuition; the cause may run the other way." },
  { id: "s29", passage: "“You can't trust her research on air pollution. She cycles to work, so she's obviously biased against cars.”", answer: "ad_hominem",
    options: ["ad_hominem", "straw_man", "appeal_to_emotion", "no_true_scotsman"], explain: "Her way of travelling is used to dismiss the research instead of examining its data." },
  { id: "s30", passage: "“Every brick in this wall is light, so the wall must be light.”", answer: "composition",
    options: ["composition", "equivocation", "hasty_generalisation", "begging_question"], explain: "Many light bricks together make a heavy wall; the property doesn't carry from parts to whole." },
];

export const fallacyById = (id: string) => FALLACIES.find((f) => f.id === id);
