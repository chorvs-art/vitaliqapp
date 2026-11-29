/**
 * Curated evidence library for the interpretation layer.
 *
 * Every entry was checked against its published abstract (PubMed / Europe PMC / publisher
 * page) on 2026-11-29. Summaries are short paraphrases of the abstract, not quotations, and
 * only claims the abstract states are used. A reference describes measurement in general; it is
 * never evidence for why a particular person's reading changed.
 */
import type { HealthMetricKey } from '../health-data.types';

export type ReferenceId = 'R01' | 'R02' | 'R03' | 'R04' | 'R05' | 'R06' | 'R07';

export type EvidenceReference = {
  id: ReferenceId;
  title: string;
  /** Authors, or the issuing organization. */
  authors: string;
  organization: string | null;
  year: number;
  /** Journal or publisher, with volume and pages where known. */
  publisher: string;
  doi: string | null;
  pmid: string | null;
  pmcid: string | null;
  url: string;
  metrics: readonly HealthMetricKey[];
  /** Short paraphrase of the abstract. */
  summary: string;
  supports: readonly string[];
  doesNotEstablish: readonly string[];
  /** How the details above were checked. */
  verification: string;
};

const CHECKED = 'Title, authors, journal and DOI checked against the published abstract on 2026-11-29.';

export const REFERENCES: Record<ReferenceId, EvidenceReference> = {
  R01: {
    id: 'R01',
    title:
      'Keeping Pace with Wearables: A Living Umbrella Review of Systematic Reviews Evaluating the Accuracy of Consumer Wearable Technologies in Health Measurement',
    authors: 'Doherty C, Baldwin M, Keogh A, Caulfield B, Argent R',
    organization: null,
    year: 2024,
    publisher: 'Sports Medicine 54(11):2907–2926',
    doi: '10.1007/s40279-024-02077-2',
    pmid: '39080098',
    pmcid: 'PMC11560992',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11560992/',
    metrics: ['restingHeartRate', 'heartRate', 'sleepSession', 'steps'],
    summary:
      'An umbrella review of 24 systematic reviews (249 validation studies). Only about 11% of the consumer wearables it identified had been validated for at least one measure. Heart rate showed a mean bias of roughly ±3%, step counts were mostly underestimated, and total sleep time was usually overestimated, typically by more than 10%.',
    supports: [
      'Measurement accuracy differs between devices and between measures.',
      'Most consumer devices lack published validation for most measures.',
      'Heart rate is among the better-validated wearable measures; sleep time and steps carry larger errors.',
    ],
    doesNotEstablish: [
      'The accuracy of any specific device or of one person’s readings.',
      'Anything about HRV, respiratory rate or skin temperature, which the abstract does not cover.',
    ],
    verification: CHECKED,
  },
  R02: {
    id: 'R02',
    title: 'Guidelines for Rigor and Reproducibility of Heart Rate Variability Within Human Cardiovascular Research',
    authors:
      'Carter JR, Jenkins NDM, Bigalke JA, Robinson AT, Keller-Ross ML, Greaney JL, Fonkoue IT, Fadel PJ, Macefield VG, Charkoudian N, Levine BD, Joyner MJ',
    organization: null,
    year: 2026,
    publisher: 'American Journal of Physiology – Heart and Circulatory Physiology 331(3):H918–H943',
    doi: '10.1152/ajpheart.00041.2026',
    pmid: '42495990',
    pmcid: 'PMC13477148',
    url: 'https://doi.org/10.1152/ajpheart.00041.2026',
    metrics: ['hrvRmssd'],
    summary:
      'Evidence-based guidelines for measuring and interpreting HRV. HRV is not appropriate as a specific marker of cardiac sympathetic outflow or sympathovagal balance, and "vagal tone" interpretations need caution. Age, sex, fitness, exercise, the input signal (ECG or PPG), recording length, laboratory or field setting, breathing rate and depth, and the analysis method all affect HRV values and their reliability. Wearable HRV findings should be read within these limits.',
    supports: [
      'HRV values depend on how, where and for how long they are recorded.',
      'Personal and demographic factors influence HRV.',
      'HRV should not be read as a direct measure of sympathetic activity or autonomic balance.',
    ],
    doesNotEstablish: [
      'That a change in one person’s RMSSD reflects stress, recovery or readiness.',
      'Universal normal ranges for consumer-wearable RMSSD.',
    ],
    verification: CHECKED,
  },
  R03: {
    id: 'R03',
    title: 'Consumer Sleep Technology: An American Academy of Sleep Medicine Position Statement',
    authors: 'Khosla S, Deak MC, Gault D, Goldstein CA, Hwang D, Kwon Y, et al.',
    organization: 'American Academy of Sleep Medicine',
    year: 2018,
    publisher: 'Journal of Clinical Sleep Medicine 14(5):877–880',
    doi: '10.5664/jcsm.7128',
    pmid: '29734997',
    pmcid: 'PMC5940440',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5940440/',
    metrics: ['sleepSession'],
    summary:
      'Consumer sleep technologies had not been validated against polysomnography or cleared by the US FDA, so the statement concludes they cannot be used to diagnose or treat sleep disorders. They may help a conversation with a clinician when used within an appropriate clinical evaluation.',
    supports: [
      'Consumer sleep tracking is an estimate, distinct from clinical sleep assessment.',
      'Consumer sleep data is not a basis for sleep-disorder conclusions.',
    ],
    doesNotEstablish: ['How accurate any particular device is for a particular person.'],
    verification: CHECKED,
  },
  R04: {
    id: 'R04',
    title: 'Consumer Sleep Technology: A Position Statement from the National Sleep Foundation',
    authors: 'Dzierzewski JM, Erickson AJ, Ferri R, Kanady J, Kirchhoff T, Lopos J, Seixas A, Sullivan SS',
    organization: 'National Sleep Foundation',
    year: 2026,
    publisher: 'Sleep Health 12(2):380–385',
    doi: '10.1016/j.sleh.2026.02.003',
    pmid: '41792005',
    pmcid: null,
    url: 'https://pubmed.ncbi.nlm.nih.gov/41792005/',
    metrics: ['sleepSession'],
    summary:
      'A position statement noting the wide everyday use of consumer sleep technology and its promise for individual sleep-health insights. It names understanding both the potential usefulness and the limitations of these technologies as an important first step, and calls on the public, clinicians, industry and others to act.',
    supports: ['Consumer sleep data has potential value and real limitations, and both should be understood.'],
    doesNotEstablish: ['Specific accuracy figures for sleep duration or sleep stages.', 'Any clinical meaning of one person’s sleep data.'],
    verification: CHECKED,
  },
  R05: {
    id: 'R05',
    title: 'State of the Science and Recommendations for Using Wearable Technology in Sleep and Circadian Research',
    authors: 'de Zambotti M, Goldstein C, Cook J, Menghini L, Altini M, Cheng P, Robillard R',
    organization: null,
    year: 2024,
    publisher: 'Sleep 47(4):zsad325',
    doi: '10.1093/sleep/zsad325',
    pmid: null,
    pmcid: null,
    url: 'https://academic.oup.com/sleep/article/47/4/zsad325/7501518',
    metrics: ['skinTemperature', 'sleepSession'],
    summary:
      'Consumer multi-sensor wearables can match or exceed traditional actigraphy in controlled settings, but their algorithms are largely undisclosed and the evidence comes mostly from young, healthy adults in laboratories. Sleep–wake misclassification and weaker performance outside the main sleep period remain. Wearables may report skin temperature as a change from the person’s own previous average rather than in absolute units, and daytime readings are often confounded by room temperature and poor sensor contact.',
    supports: [
      'Wearable skin temperature is often a relative, device-specific measure.',
      'Environment and sensor contact affect skin-temperature readings.',
      'Consumer sleep estimates have known misclassification limits.',
    ],
    doesNotEstablish: ['What causes a particular skin-temperature or sleep change for one person.'],
    verification: CHECKED,
  },
  R06: {
    id: 'R06',
    title: 'Measuring Adult Breathing Pattern: Devices, Outcomes, and Evidence — A Scoping Review',
    authors: 'Martins R, Rodrigues F, Martins A, Neves B, Silva H, Guerra J, Costa S, Costa N',
    organization: null,
    year: 2026,
    publisher: 'Sleep & Breathing 30(6):286',
    doi: '10.1007/s11325-026-03834-5',
    pmid: '42862511',
    pmcid: null,
    url: 'https://pubmed.ncbi.nlm.nih.gov/42862511/',
    metrics: ['respiratoryRate'],
    summary:
      'A scoping review of 31 studies of instruments that measure adult breathing pattern, including wearable sensors. Agreement with reference methods was generally high for respiratory rate, but most studies were small, in laboratories or fixed postures, and used varied processing that limits comparison. No single instrument met all measurement criteria across settings; use is strongest for respiratory rate and trends under controlled conditions.',
    supports: [
      'Respiratory rate is one of the better-agreeing breathing measures under controlled conditions.',
      'Real-world comparability between devices is limited.',
    ],
    doesNotEstablish: ['The accuracy of overnight respiratory rate from a specific consumer wearable.'],
    verification: CHECKED,
  },
  R07: {
    id: 'R07',
    title:
      'Comparison of Daily Step Counts Among Wearable Devices in Free-Living Adults: A Systematic Review and Network Meta-Analysis',
    authors: 'Paluch AE, Evenson KR, Eberl EM, Marcotte SP, Parvizi P, Rees-Punia E, Toth L, Bassett DR',
    organization: null,
    year: 2026,
    publisher: 'Journal of Sport and Health Science 15:101162',
    doi: '10.1016/j.jshs.2026.101162',
    pmid: '42492741',
    pmcid: 'PMC13744342',
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13744342/',
    metrics: ['steps'],
    summary:
      'Across 59 free-living studies, hip-worn research devices, consumer devices and pedometers gave broadly similar daily step totals. Wrist- and ankle-worn research devices counted roughly 15–30% more steps than hip-worn devices, and consumer wrist devices about 3–15% more.',
    supports: ['Daily step totals differ by device type and wear location.', 'Step totals from different devices are not directly interchangeable.'],
    doesNotEstablish: ['That any device’s count is exact for a particular person.'],
    verification: CHECKED,
  },
};

export const REFERENCE_IDS = Object.keys(REFERENCES) as ReferenceId[];

/** Short citation, for example "Doherty et al. 2024". */
export function citation(id: ReferenceId): string {
  const r = REFERENCES[id];
  const first = r.organization ?? `${r.authors.split(',')[0].split(' ')[0]} et al.`;
  return `${first} ${r.year}`;
}
