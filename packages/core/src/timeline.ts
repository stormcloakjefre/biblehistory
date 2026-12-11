/**
 * The timeline of the church's history that the library's books sit on: its
 * eras, the people who wrote (or are written about in) the library's books,
 * and the events that frame them.
 *
 * Dates follow the usual reference works (Oxford Dictionary of the Christian
 * Church, Schaff). Where they are uncertain the display says "c." and the
 * number is the commonly given estimate; numbers place an entry on the line,
 * the display is what a reader sees. Books are found by their catalogue key
 * (a regular expression over it) or by the author's name as the library gives
 * it, so an upload by the same author is found as well.
 */

export interface TimelineEra {
  id: string;
  name: string;
  from: number;
  to: number;
  /** One or two sentences: what changes in this era. */
  summary: string;
}

/** A book written in a person's lifetime, placed at the year it was written. */
export interface TimelineWork {
  /** Catalogue keys it covers (regular expression source). */
  keys: string;
  /** When it was written, as shown ('c. 397–400'); the year it is placed at comes from it. */
  written: string;
}

export interface TimelinePerson {
  id: string;
  name: string;
  born: number;
  died: number;
  /** The span as shown: 'c. 354–430', 'd. c. 99'. */
  dates: string;
  /** Who they were, in a line. */
  role: string;
  /** Catalogue keys of the books they wrote (regular expression source). */
  keys?: string;
  /** The author name as the library gives it, where it differs from `name` or covers uploads. */
  authors?: string[];
  /** Books about them (regular expression source over catalogue keys). */
  about?: string;
  /** When their books in the library were written, where the catalogue date is a translation's. */
  works?: TimelineWork[];
}

export interface TimelineEvent {
  id: string;
  year: number;
  /** Where an event lasts: its last year. */
  to?: number;
  /** As shown: '325', 'c. 49', '1734–1743'. */
  dates: string;
  title: string;
  summary: string;
  kind: 'church' | 'council' | 'persecution' | 'scripture' | 'revival' | 'mission' | 'world';
  /** A passage of Scripture it is told in ('Acts.2'). */
  ref?: string;
  /** Books in the library it concerns (regular expression source over catalogue keys). */
  keys?: string;
}

export const TIMELINE_ERAS: TimelineEra[] = [
  {
    id: 'apostolic',
    name: 'The Apostolic Age',
    from: 30,
    to: 100,
    summary:
      'From Pentecost to the death of the last apostles: the gospel spreads from Jerusalem across the Roman world, and the New Testament is written.',
  },
  {
    id: 'ante-nicene',
    name: 'The Ante-Nicene Church',
    from: 100,
    to: 325,
    summary:
      'Bishops, apologists and martyrs: a church without legal standing answers its critics, resists heresy and endures persecution, until Constantine.',
  },
  {
    id: 'nicene',
    name: 'The Nicene and Post-Nicene Fathers',
    from: 325,
    to: 750,
    summary:
      'Councils settle the doctrine of the Trinity and of Christ; the great preachers, theologians and historians of East and West write.',
  },
  {
    id: 'medieval',
    name: 'The Medieval Church',
    from: 750,
    to: 1500,
    summary:
      'Monasteries, schools and missions carry the faith across Europe; East and West part, and calls for reform grow.',
  },
  {
    id: 'reformation',
    name: 'The Reformation',
    from: 1500,
    to: 1650,
    summary:
      'Scripture in the common tongue and justification by faith: Protestant churches form, and the Bible is printed and translated as never before.',
  },
  {
    id: 'puritan',
    name: 'Puritans and Nonconformists',
    from: 1650,
    to: 1730,
    summary:
      'English and Scottish pastors write the practical, searching divinity of the Puritans, often in prison or ejected from their pulpits.',
  },
  {
    id: 'awakening',
    name: 'The Great Awakening',
    from: 1730,
    to: 1800,
    summary:
      'Revival on both sides of the Atlantic: field preaching, Methodism, and the birth of the evangelical movement.',
  },
  {
    id: 'missions',
    name: 'Missions and Revival',
    from: 1800,
    to: 1880,
    summary:
      'The great century of missions, faith works and mass evangelism, with revivals in America and Britain.',
  },
  {
    id: 'holiness',
    name: 'Holiness and Pentecost',
    from: 1880,
    to: 1950,
    summary:
      'The deeper-life and holiness movements, Keswick and divine healing, and the Pentecostal revival that went round the world.',
  },
  {
    id: 'renewal',
    name: 'Healing Revival and Renewal',
    from: 1950,
    to: 2000,
    summary:
      'The healing tents of the 1950s, the charismatic renewal in the older churches, and evangelists on radio and television. Their books are still in copyright, so the library has the people but not their writings.',
  },
];

export const TIMELINE_PEOPLE: TimelinePerson[] = [
  // ---------------------------------------------------------------- apostolic
  {
    id: 'josephus',
    name: 'Flavius Josephus',
    born: 37,
    died: 100,
    dates: '37–c. 100',
    role: 'Jewish historian of the war with Rome and the fall of Jerusalem',
    keys: '^pg-josephus-',
    works: [
      { keys: '^pg-josephus-wars$', written: 'c. 75' },
      { keys: '^pg-josephus-antiquities$', written: '93–94' },
      { keys: '^pg-josephus-life$', written: 'c. 94–99' },
      { keys: '^pg-josephus-apion$', written: 'c. 97' },
    ],
  },
  {
    id: 'clement-rome',
    name: 'Clement of Rome',
    born: 35,
    died: 99,
    dates: 'd. c. 99',
    role: 'Bishop of Rome; his letter to the Corinthians is the earliest Christian writing outside the New Testament',
    keys: '^(anf-01|pg-apostolic-fathers)$',
  },
  {
    id: 'ignatius',
    name: 'Ignatius of Antioch',
    born: 35,
    died: 108,
    dates: 'c. 35–c. 108',
    role: 'Bishop of Antioch, who wrote seven letters on his way to martyrdom in Rome',
    keys: '^(anf-01|pg-apostolic-fathers)$',
  },
  // ------------------------------------------------------------- ante-nicene
  {
    id: 'papias',
    name: 'Papias of Hierapolis',
    born: 60,
    died: 130,
    dates: 'c. 60–c. 130',
    role: 'Bishop who gathered what the elders had heard from the apostles about the Gospels',
    keys: '^(anf-01|pg-apostolic-fathers)$',
  },
  {
    id: 'polycarp',
    name: 'Polycarp of Smyrna',
    born: 69,
    died: 155,
    dates: 'c. 69–c. 155',
    role: 'Disciple of John the apostle and bishop of Smyrna, burned at the stake aged eighty-six',
    keys: '^(anf-01|pg-apostolic-fathers)$',
  },
  {
    id: 'justin',
    name: 'Justin Martyr',
    born: 100,
    died: 165,
    dates: 'c. 100–c. 165',
    role: 'Philosopher turned apologist, who defended the faith before the emperor and was beheaded in Rome',
    keys: '^anf-01$',
  },
  {
    id: 'tatian',
    name: 'Tatian',
    born: 120,
    died: 180,
    dates: 'c. 120–c. 180',
    role: 'Assyrian apologist, pupil of Justin, who wove the four Gospels into one (the Diatessaron)',
    keys: '^anf-(02|09)$',
  },
  {
    id: 'irenaeus',
    name: 'Irenaeus of Lyons',
    born: 130,
    died: 202,
    dates: 'c. 130–c. 202',
    role: 'Bishop of Lyons, hearer of Polycarp, whose Against Heresies answered the Gnostics',
    keys: '^anf-01$',
    about: '^pg-beaven-irenaeus$',
  },
  {
    id: 'athenagoras',
    name: 'Athenagoras of Athens',
    born: 133,
    died: 190,
    dates: 'c. 133–c. 190',
    role: 'Athenian apologist who pleaded the Christians’ case to Marcus Aurelius',
    keys: '^anf-02$',
  },
  {
    id: 'theophilus',
    name: 'Theophilus of Antioch',
    born: 120,
    died: 183,
    dates: 'd. c. 183',
    role: 'Bishop of Antioch; the first writer known to speak of God as a Trinity (trias)',
    keys: '^anf-02$',
  },
  {
    id: 'clement-alexandria',
    name: 'Clement of Alexandria',
    born: 150,
    died: 215,
    dates: 'c. 150–c. 215',
    role: 'Teacher of the catechetical school at Alexandria, who set the faith beside Greek learning',
    keys: '^(anf-02|pg-clement-alex-\\d)$',
  },
  {
    id: 'tertullian',
    name: 'Tertullian',
    born: 155,
    died: 220,
    dates: 'c. 155–c. 220',
    role: 'Lawyer of Carthage, father of Latin theology, who coined the word Trinity',
    keys: '^anf-0[34]$',
  },
  {
    id: 'hippolytus',
    name: 'Hippolytus of Rome',
    born: 170,
    died: 235,
    dates: 'c. 170–c. 235',
    role: 'Roman presbyter and scholar who catalogued the heresies of his day, and died in exile',
    keys: '^(anf-05|pg-hippolytus-\\d)$',
    works: [{ keys: '^pg-hippolytus-\\d$', written: 'c. 225' }],
  },
  {
    id: 'origen',
    name: 'Origen',
    born: 185,
    died: 253,
    dates: 'c. 185–c. 253',
    role: 'Alexandrian scholar and exegete, the most prolific writer of the early church, tortured under Decius',
    keys: '^(anf-0[49]|pg-origen-\\d)$',
  },
  {
    id: 'cyprian',
    name: 'Cyprian of Carthage',
    born: 210,
    died: 258,
    dates: 'c. 210–258',
    role: 'Bishop of Carthage through persecution and plague, martyred under Valerian',
    keys: '^anf-05$',
  },
  {
    id: 'gregory-thaumaturgus',
    name: 'Gregory Thaumaturgus',
    born: 213,
    died: 270,
    dates: 'c. 213–c. 270',
    role: 'Pupil of Origen and bishop of Neocaesarea, the “Wonderworker” of Pontus',
    keys: '^anf-06$',
  },
  {
    id: 'methodius',
    name: 'Methodius of Olympus',
    born: 250,
    died: 311,
    dates: 'd. c. 311',
    role: 'Bishop and critic of Origen, author of the Banquet of the Ten Virgins',
    keys: '^anf-06$',
  },
  {
    id: 'lactantius',
    name: 'Lactantius',
    born: 250,
    died: 325,
    dates: 'c. 250–c. 325',
    role: 'Rhetorician of North Africa, “the Christian Cicero”, tutor to Constantine’s son',
    keys: '^anf-07$',
  },
  // ------------------------------------------------------------------ nicene
  {
    id: 'eusebius',
    name: 'Eusebius of Caesarea',
    born: 260,
    died: 339,
    dates: 'c. 260–c. 339',
    role: 'Bishop of Caesarea and the father of church history',
    keys: '^npnf2-01$',
  },
  {
    id: 'aphrahat',
    name: 'Aphrahat',
    born: 270,
    died: 345,
    dates: 'c. 270–c. 345',
    role: 'The “Persian Sage”, earliest of the Syriac Fathers',
    keys: '^npnf2-13$',
  },
  {
    id: 'athanasius',
    name: 'Athanasius of Alexandria',
    born: 296,
    died: 373,
    dates: 'c. 296–373',
    role: 'Bishop of Alexandria, five times exiled for defending the full deity of Christ against Arius',
    keys: '^npnf2-04$',
    about: '^pg-(forbes-athanasius|gwatkin-arian)$',
  },
  {
    id: 'ephrem',
    name: 'Ephrem the Syrian',
    born: 306,
    died: 373,
    dates: 'c. 306–373',
    role: 'Deacon of Nisibis and Edessa, poet and hymn-writer, “the Harp of the Spirit”',
    keys: '^npnf2-13$',
  },
  {
    id: 'hilary',
    name: 'Hilary of Poitiers',
    born: 310,
    died: 367,
    dates: 'c. 310–c. 367',
    role: 'Bishop of Poitiers, “the Athanasius of the West”, who wrote On the Trinity in exile',
    keys: '^npnf2-09$',
  },
  {
    id: 'cyril-jerusalem',
    name: 'Cyril of Jerusalem',
    born: 313,
    died: 386,
    dates: 'c. 313–386',
    role: 'Bishop of Jerusalem, whose lectures prepared new believers for baptism',
    keys: '^npnf2-07$',
  },
  {
    id: 'gregory-nazianzus',
    name: 'Gregory of Nazianzus',
    born: 329,
    died: 390,
    dates: 'c. 329–390',
    role: 'Cappadocian Father, “the Theologian”, whose orations on the Trinity shaped the Council of 381',
    keys: '^npnf2-07$',
  },
  {
    id: 'basil',
    name: 'Basil the Great',
    born: 330,
    died: 379,
    dates: 'c. 330–379',
    role: 'Cappadocian Father, bishop of Caesarea, defender of the Holy Spirit’s deity and founder of hospitals',
    keys: '^npnf2-08$',
  },
  {
    id: 'gregory-nyssa',
    name: 'Gregory of Nyssa',
    born: 335,
    died: 395,
    dates: 'c. 335–c. 395',
    role: 'Cappadocian Father, Basil’s brother, philosopher and mystic',
    keys: '^npnf2-05$',
  },
  {
    id: 'ambrose',
    name: 'Ambrose of Milan',
    born: 339,
    died: 397,
    dates: 'c. 339–397',
    role: 'Governor made bishop of Milan by acclaim; preacher, hymn-writer, and Augustine’s mentor',
    keys: '^npnf2-10$',
  },
  {
    id: 'rufinus',
    name: 'Rufinus of Aquileia',
    born: 345,
    died: 411,
    dates: 'c. 345–411',
    role: 'Monk and translator who brought Greek theology to the Latin West',
    keys: '^npnf2-03$',
  },
  {
    id: 'chrysostom',
    name: 'John Chrysostom',
    born: 347,
    died: 407,
    dates: 'c. 347–407',
    role: 'Preacher of Antioch and archbishop of Constantinople, “Golden-mouthed”, who died in exile',
    keys: '^(npnf1-(09|1[0-4])|pg-chrysostom-leaves)$',
  },
  {
    id: 'jerome',
    name: 'Jerome',
    born: 347,
    died: 420,
    dates: 'c. 347–420',
    role: 'Scholar of Bethlehem who translated the Bible into Latin (the Vulgate)',
    keys: '^npnf2-0[36]$',
  },
  {
    id: 'augustine',
    name: 'Augustine of Hippo',
    born: 354,
    died: 430,
    dates: '354–430',
    role: 'Bishop of Hippo, the most influential theologian of the West: grace, the Trinity, the two cities',
    keys: '^(npnf1-0[1-8]|pg-augustine-)',
    authors: ['Augustine of Hippo', 'St. Augustin', 'Augustine'],
    works: [
      { keys: '^pg-augustine-confessions$', written: 'c. 397–400' },
      { keys: '^pg-augustine-city-\\d$', written: '413–426' },
    ],
  },
  {
    id: 'cassian',
    name: 'John Cassian',
    born: 360,
    died: 435,
    dates: 'c. 360–c. 435',
    role: 'Monk who brought the wisdom of the Egyptian desert to the monasteries of Gaul',
    keys: '^npnf2-11$',
  },
  {
    id: 'sulpicius',
    name: 'Sulpicius Severus',
    born: 363,
    died: 425,
    dates: 'c. 363–c. 425',
    role: 'Historian and biographer of Martin of Tours',
    keys: '^npnf2-11$',
  },
  {
    id: 'socrates',
    name: 'Socrates Scholasticus',
    born: 380,
    died: 440,
    dates: 'c. 380–c. 440',
    role: 'Lawyer of Constantinople who continued Eusebius’ church history to 439',
    keys: '^npnf2-02$',
  },
  {
    id: 'theodoret',
    name: 'Theodoret of Cyrrhus',
    born: 393,
    died: 458,
    dates: 'c. 393–c. 458',
    role: 'Bishop, exegete and historian of the Antiochene school',
    keys: '^npnf2-03$',
  },
  {
    id: 'sozomen',
    name: 'Sozomen',
    born: 400,
    died: 450,
    dates: 'c. 400–c. 450',
    role: 'Historian of the church from Constantine to Theodosius II',
    keys: '^npnf2-02$',
  },
  {
    id: 'leo',
    name: 'Leo the Great',
    born: 400,
    died: 461,
    dates: 'c. 400–461',
    role: 'Bishop of Rome whose Tome on the two natures of Christ was acclaimed at Chalcedon',
    keys: '^npnf2-12$',
  },
  {
    id: 'vincent',
    name: 'Vincent of Lérins',
    born: 400,
    died: 445,
    dates: 'd. c. 445',
    role: 'Monk who defined catholic faith as what has been believed “everywhere, always, by all”',
    keys: '^npnf2-11$',
  },
  {
    id: 'boethius',
    name: 'Boethius',
    born: 477,
    died: 524,
    dates: 'c. 477–524',
    role: 'Roman statesman who wrote The Consolation of Philosophy awaiting execution',
    keys: '^pg-boethius-',
    works: [{ keys: '^pg-boethius-consolation$', written: 'c. 524' }],
  },
  {
    id: 'gregory-great',
    name: 'Gregory the Great',
    born: 540,
    died: 604,
    dates: 'c. 540–604',
    role: 'Bishop of Rome, pastor and reformer, who sent Augustine’s mission to the English',
    keys: '^npnf2-1[23]$',
  },
  {
    id: 'john-damascus',
    name: 'John of Damascus',
    born: 675,
    died: 749,
    dates: 'c. 675–749',
    role: 'Monk of Mar Saba whose Exposition of the Orthodox Faith summed up the Greek Fathers',
    keys: '^npnf2-09$',
  },
  {
    id: 'hus',
    name: 'Jan Hus',
    born: 1369,
    died: 1415,
    dates: 'c. 1369–1415',
    role: 'Preacher of Prague who called the church back to Scripture, burned at the Council of Constance',
    authors: ['John Huss'],
    works: [{ keys: '^pg-hus-letters$', written: '1412–1415' }],
  },
  {
    id: 'kempis',
    name: 'Thomas à Kempis',
    born: 1380,
    died: 1471,
    dates: 'c. 1380–1471',
    role: 'Augustinian canon of the Low Countries, and the likely author of The Imitation of Christ',
  },
  // ------------------------------------------------------------- reformation
  {
    id: 'luther',
    name: 'Martin Luther',
    born: 1483,
    died: 1546,
    dates: '1483–1546',
    role: 'Augustinian friar of Wittenberg whose Ninety-five Theses began the Reformation',
  },
  {
    id: 'tyndale',
    name: 'William Tyndale',
    born: 1494,
    died: 1536,
    dates: 'c. 1494–1536',
    role: 'Translator of the first printed English New Testament, strangled and burned for it',
  },
  {
    id: 'latimer',
    name: 'Hugh Latimer',
    born: 1487,
    died: 1555,
    dates: 'c. 1487–1555',
    role: 'Bishop of Worcester and plain-spoken preacher, burned at Oxford with Ridley',
  },
  {
    id: 'melanchthon',
    name: 'Philip Melanchthon',
    born: 1497,
    died: 1560,
    dates: '1497–1560',
    role: 'Luther’s colleague at Wittenberg and author of the Augsburg Confession',
    authors: ['Philipp Melanchthon'],
  },
  {
    id: 'calvin',
    name: 'John Calvin',
    born: 1509,
    died: 1564,
    dates: '1509–1564',
    role: 'Reformer of Geneva, author of the Institutes of the Christian Religion',
  },
  {
    id: 'knox',
    name: 'John Knox',
    born: 1514,
    died: 1572,
    dates: 'c. 1514–1572',
    role: 'Galley slave turned reformer, who led the Reformation in Scotland',
  },
  {
    id: 'foxe',
    name: 'John Foxe',
    born: 1517,
    died: 1587,
    dates: '1516/17–1587',
    role: 'Martyrologist whose Acts and Monuments told of the Protestant martyrs',
    authors: ['John Fox'],
  },
  {
    id: 'rutherford',
    name: 'Samuel Rutherford',
    born: 1600,
    died: 1661,
    dates: 'c. 1600–1661',
    role: 'Scottish Covenanter whose letters from exile are among the treasures of devotion',
  },
  // ----------------------------------------------------------------- puritan
  {
    id: 'eliot',
    name: 'John Eliot',
    born: 1604,
    died: 1690,
    dates: '1604–1690',
    role: 'Puritan “Apostle to the Indians” who translated the Bible into Massachusett',
    about: '^pg-adams-eliot$',
  },
  {
    id: 'fox',
    name: 'George Fox',
    born: 1624,
    died: 1691,
    dates: '1624–1691',
    role: 'Founder of the Society of Friends (Quakers), itinerant preacher of the inward light',
    keys: '^pg-fox-journal-',
  },
  {
    id: 'lawrence',
    name: 'Brother Lawrence',
    born: 1614,
    died: 1691,
    dates: 'c. 1614–1691',
    role: 'Carmelite lay brother of Paris, who practised the presence of God in the monastery kitchen',
  },
  {
    id: 'owen',
    name: 'John Owen',
    born: 1616,
    died: 1683,
    dates: '1616–1683',
    role: 'Puritan theologian, chaplain to Cromwell and vice-chancellor of Oxford, “the prince of the Puritans”',
  },
  {
    id: 'baxter',
    name: 'Richard Baxter',
    born: 1615,
    died: 1691,
    dates: '1615–1691',
    role: 'Puritan pastor of Kidderminster, writer of The Reformed Pastor and The Saints’ Everlasting Rest',
  },
  {
    id: 'bunyan',
    name: 'John Bunyan',
    born: 1628,
    died: 1688,
    dates: '1628–1688',
    role: 'Tinker and Baptist preacher of Bedford who wrote The Pilgrim’s Progress in prison',
  },
  {
    id: 'charnock',
    name: 'Stephen Charnock',
    born: 1628,
    died: 1680,
    dates: '1628–1680',
    role: 'Puritan divine whose discourses on the attributes of God were published after his death',
  },
  {
    id: 'henry',
    name: 'Matthew Henry',
    born: 1662,
    died: 1714,
    dates: '1662–1714',
    role: 'Nonconformist minister of Chester whose commentary has been read for three centuries',
  },
  // --------------------------------------------------------------- awakening
  {
    id: 'edwards',
    name: 'Jonathan Edwards',
    born: 1703,
    died: 1758,
    dates: '1703–1758',
    role: 'Pastor of Northampton, theologian of the Great Awakening',
  },
  {
    id: 'wesley',
    name: 'John Wesley',
    born: 1703,
    died: 1791,
    dates: '1703–1791',
    role: 'Anglican priest and field preacher who founded Methodism and rode 250,000 miles',
  },
  {
    id: 'whitefield',
    name: 'George Whitefield',
    born: 1714,
    died: 1770,
    dates: '1714–1770',
    role: 'Evangelist of the Awakening who preached to crowds in the open air on both sides of the Atlantic',
    about: '^pg-ryle-whitefield$',
  },
  {
    id: 'brainerd',
    name: 'David Brainerd',
    born: 1718,
    died: 1747,
    dates: '1718–1747',
    role: 'Missionary to the Delaware and Susquehanna peoples, whose diary Edwards published',
    about: '^pg-edwards-brainerd$',
  },
  {
    id: 'william-carey',
    name: 'William Carey',
    born: 1761,
    died: 1834,
    dates: '1761–1834',
    role: 'Shoemaker and Baptist missionary to India, “the father of modern missions”',
    about: '^pg-smith-carey$',
  },
  // ---------------------------------------------------------------- missions
  {
    id: 'martyn',
    name: 'Henry Martyn',
    born: 1781,
    died: 1812,
    dates: '1781–1812',
    role: 'Chaplain in India who translated the New Testament into Urdu and Persian',
    about: '^pg-smith-martyn$',
  },
  {
    id: 'cartwright',
    name: 'Peter Cartwright',
    born: 1785,
    died: 1872,
    dates: '1785–1872',
    role: 'Methodist circuit rider of the American frontier',
    keys: '^ia-cartwright-',
  },
  {
    id: 'judson',
    name: 'Adoniram Judson',
    born: 1788,
    died: 1850,
    dates: '1788–1850',
    role: 'American Baptist missionary to Burma and translator of the Burmese Bible',
    about: '^pg-judson-life$',
  },
  {
    id: 'duff',
    name: 'Alexander Duff',
    born: 1806,
    died: 1878,
    dates: '1806–1878',
    role: 'Scottish missionary educator in Calcutta',
    about: '^pg-aloe-duff$',
  },
  {
    id: 'livingstone',
    name: 'David Livingstone',
    born: 1813,
    died: 1873,
    dates: '1813–1873',
    role: 'Scottish missionary and explorer of central Africa',
    keys: '^pg-livingstone-travels$',
  },
  {
    id: 'patteson',
    name: 'John Coleridge Patteson',
    born: 1827,
    died: 1871,
    dates: '1827–1871',
    role: 'First bishop of Melanesia, killed in the Santa Cruz islands',
    about: '^pg-yonge-patteson$',
  },
  {
    id: 'gordon',
    name: 'A. J. Gordon',
    born: 1836,
    died: 1895,
    dates: '1836–1895',
    role: 'Boston Baptist pastor who wrote on divine healing and the Holy Spirit',
    keys: '^ia-gordon-',
  },
  {
    id: 'chalmers',
    name: 'James Chalmers',
    born: 1841,
    died: 1901,
    dates: '1841–1901',
    role: 'Missionary to New Guinea, killed on Goaribari Island',
    keys: '^pg-chalmers-',
  },
  {
    id: 'gilmour',
    name: 'James Gilmour',
    born: 1843,
    died: 1891,
    dates: '1843–1891',
    role: 'Missionary who lived as a nomad among the Mongols',
    keys: '^pg-gilmour-',
  },
  {
    id: 'finney',
    name: 'Charles G. Finney',
    born: 1792,
    died: 1875,
    dates: '1792–1875',
    role: 'Lawyer turned evangelist of the Second Great Awakening, later president of Oberlin College',
    authors: ['Charles Finney'],
  },
  {
    id: 'daubigne',
    name: 'J. H. Merle d’Aubigné',
    born: 1794,
    died: 1872,
    dates: '1794–1872',
    role: 'Genevan pastor and historian of the Reformation',
    authors: ["J. H. Merle d'Aubigné"],
  },
  {
    id: 'newman',
    name: 'John Henry Newman',
    born: 1801,
    died: 1890,
    dates: '1801–1890',
    role: 'Oxford churchman and historian of doctrine, who became a Roman Catholic cardinal',
  },
  {
    id: 'beaven',
    name: 'James Beaven',
    born: 1801,
    died: 1875,
    dates: '1801–1875',
    role: 'Anglican divine and professor at King’s College, Toronto',
  },
  {
    id: 'bonar',
    name: 'Andrew A. Bonar',
    born: 1810,
    died: 1892,
    dates: '1810–1892',
    role: 'Free Church minister of Glasgow and M’Cheyne’s friend and biographer',
  },
  {
    id: 'mccheyne',
    name: 'Robert Murray M’Cheyne',
    born: 1813,
    died: 1843,
    dates: '1813–1843',
    role: 'Minister of St Peter’s, Dundee, who saw revival there and died at twenty-nine',
    about: '^pg-bonar-mcheyne$',
  },
  {
    id: 'muller',
    name: 'George Müller',
    born: 1805,
    died: 1898,
    dates: '1805–1898',
    role: 'Evangelist of Bristol who cared for 10,000 orphans, asking no one but God for money',
  },
  {
    id: 'ryle',
    name: 'J. C. Ryle',
    born: 1816,
    died: 1900,
    dates: '1816–1900',
    role: 'Evangelical writer and first bishop of Liverpool',
  },
  {
    id: 'hood',
    name: 'Edwin Paxton Hood',
    born: 1820,
    died: 1885,
    dates: '1820–1885',
    role: 'Congregational minister and writer on the eighteenth-century revival',
  },
  {
    id: 'tyerman',
    name: 'Luke Tyerman',
    born: 1820,
    died: 1889,
    dates: '1820–1889',
    role: 'Methodist minister and historian of Wesley and the early Methodists',
  },
  {
    id: 'schaff',
    name: 'Philip Schaff',
    born: 1819,
    died: 1893,
    dates: '1819–1893',
    role: 'Swiss-born church historian of New York, editor of the Fathers and the creeds',
  },
  {
    id: 'paton',
    name: 'John G. Paton',
    born: 1824,
    died: 1907,
    dates: '1824–1907',
    role: 'Scottish missionary to the New Hebrides, among peoples who had killed the missionaries before him',
  },
  {
    id: 'murray',
    name: 'Andrew Murray',
    born: 1828,
    died: 1917,
    dates: '1828–1917',
    role: 'South African pastor and writer on prayer, abiding in Christ and the deeper life',
  },
  {
    id: 'catherine-booth',
    name: 'Catherine Booth',
    born: 1829,
    died: 1890,
    dates: '1829–1890',
    role: 'Preacher and co-founder, with William Booth, of the Salvation Army',
  },
  {
    id: 'hudson-taylor',
    name: 'J. Hudson Taylor',
    born: 1832,
    died: 1905,
    dates: '1832–1905',
    role: 'Missionary to China and founder of the China Inland Mission',
  },
  {
    id: 'bounds',
    name: 'E. M. Bounds',
    born: 1835,
    died: 1913,
    dates: '1835–1913',
    role: 'Methodist pastor and Civil War chaplain, who rose at four each morning to pray',
    authors: ['Edward M. Bounds'],
  },
  {
    id: 'spurgeon',
    name: 'C. H. Spurgeon',
    born: 1834,
    died: 1892,
    dates: '1834–1892',
    role: 'Baptist preacher of London’s Metropolitan Tabernacle, “the prince of preachers”',
  },
  {
    id: 'moody',
    name: 'D. L. Moody',
    born: 1837,
    died: 1899,
    dates: '1837–1899',
    role: 'Shoe salesman turned evangelist, who preached to millions in America and Britain',
  },
  {
    id: 'simpson',
    name: 'A. B. Simpson',
    born: 1843,
    died: 1919,
    dates: '1843–1919',
    role: 'Presbyterian pastor who founded the Christian and Missionary Alliance and taught divine healing',
  },
  {
    id: 'lindsay',
    name: 'Thomas M. Lindsay',
    born: 1843,
    died: 1914,
    dates: '1843–1914',
    role: 'Principal of the Free Church College, Glasgow, and historian of the Reformation',
  },
  {
    id: 'gwatkin',
    name: 'H. M. Gwatkin',
    born: 1844,
    died: 1916,
    dates: '1844–1916',
    role: 'Cambridge historian of the early church and of the Arian controversy',
  },
  {
    id: 'meyer',
    name: 'F. B. Meyer',
    born: 1847,
    died: 1929,
    dates: '1847–1929',
    role: 'Baptist pastor of London and Keswick speaker, writer of devotional biographies',
  },
  {
    id: 'ramsay',
    name: 'W. M. Ramsay',
    born: 1851,
    died: 1939,
    dates: '1851–1939',
    role: 'Archaeologist of Asia Minor whose travels confirmed Luke’s accuracy',
  },
  // ---------------------------------------------------------------- holiness
  {
    id: 'woodworth-etter',
    name: 'Maria Woodworth-Etter',
    born: 1844,
    died: 1924,
    dates: '1844–1924',
    role: 'Healing evangelist whose tent meetings ran from the 1880s into the Pentecostal years',
    keys: '^ia-etter-',
  },
  {
    id: 'dowie',
    name: 'John Alexander Dowie',
    born: 1847,
    died: 1907,
    dates: '1847–1907',
    role: 'Scottish-Australian healing evangelist who founded Zion, Illinois',
    keys: '^ia-dowie-',
  },
  {
    id: 'slessor',
    name: 'Mary Slessor',
    born: 1848,
    died: 1915,
    dates: '1848–1915',
    role: 'Dundee mill girl who became a missionary in Calabar, Nigeria',
    about: '^pg-livingstone-slessor$',
  },
  {
    id: 'stead',
    name: 'W. T. Stead',
    born: 1849,
    died: 1912,
    dates: '1849–1912',
    role: 'Journalist who reported the Welsh Revival; lost on the Titanic',
    keys: '^ia-stead-',
  },
  {
    id: 'montgomery',
    name: 'Carrie Judd Montgomery',
    born: 1858,
    died: 1946,
    dates: '1858–1946',
    role: 'Healed as a young woman, she wrote and taught on divine healing and joined the Pentecostals',
    keys: '^ia-montgomery-',
  },
  {
    id: 'campbell-morgan',
    name: 'G. Campbell Morgan',
    born: 1863,
    died: 1945,
    dates: '1863–1945',
    role: 'Expositor of Westminster Chapel, London, who went to see the Welsh Revival',
    keys: '^ia-morgan-',
  },
  {
    id: 'lake',
    name: 'John G. Lake',
    born: 1870,
    died: 1935,
    dates: '1870–1935',
    role: 'Healing evangelist, missionary to South Africa and founder of healing rooms in Spokane',
  },
  {
    id: 'seymour',
    name: 'William J. Seymour',
    born: 1870,
    died: 1922,
    dates: '1870–1922',
    role: 'Preacher of the Azusa Street Revival in Los Angeles',
  },
  {
    id: 'parham',
    name: 'Charles F. Parham',
    born: 1873,
    died: 1929,
    dates: '1873–1929',
    role: 'Kansas Bible school teacher whose students began speaking in tongues in 1901',
  },
  {
    id: 'bosworth',
    name: 'F. F. Bosworth',
    born: 1877,
    died: 1958,
    dates: '1877–1958',
    role: 'Healing evangelist whose sermons on healing in the atonement are still read',
    keys: '^ia-bosworth-',
  },
  {
    id: 'evan-roberts',
    name: 'Evan Roberts',
    born: 1878,
    died: 1951,
    dates: '1878–1951',
    role: 'Young collier and student at the centre of the Welsh Revival',
    keys: '^ia-welsh-revival-eyewitnesses$',
  },
  {
    id: 'goforth',
    name: 'Rosalind Goforth',
    born: 1864,
    died: 1942,
    dates: '1864–1942',
    role: 'Missionary to China for nearly fifty years with her husband Jonathan Goforth',
  },
  {
    id: 'carmichael',
    name: 'Amy Carmichael',
    born: 1867,
    died: 1951,
    dates: '1867–1951',
    role: 'Missionary to India for fifty-five years, rescuer of children from temple service',
  },
  {
    id: 'torrey',
    name: 'R. A. Torrey',
    born: 1856,
    died: 1928,
    dates: '1856–1928',
    role: 'Evangelist and first superintendent of the Moody Bible Institute',
  },
  {
    id: 'wigglesworth',
    name: 'Smith Wigglesworth',
    born: 1859,
    died: 1947,
    dates: '1859–1947',
    role: 'Plumber of Bradford turned Pentecostal evangelist, the “Apostle of Faith”',
  },
  {
    id: 'forbes',
    name: 'F. A. Forbes',
    born: 1869,
    died: 1936,
    dates: '1869–1936',
    role: 'Scottish writer of lives of the saints',
  },
  {
    id: 'mcpherson',
    name: 'Aimee Semple McPherson',
    born: 1890,
    died: 1944,
    dates: '1890–1944',
    role: 'Pentecostal evangelist and founder of the Foursquare Church',
  },
  // ---------------------------------------------------------------- renewal
  {
    id: 'howard-carter',
    name: 'Howard Carter',
    born: 1891,
    died: 1971,
    dates: '1891–1971',
    role: 'British Pentecostal teacher on the gifts of the Spirit',
  },
  {
    id: 'kuhlman',
    name: 'Kathryn Kuhlman',
    born: 1907,
    died: 1976,
    dates: '1907–1976',
    role: 'Healing evangelist whose meetings and television programme drew huge crowds',
  },
  {
    id: 'branham',
    name: 'William Branham',
    born: 1909,
    died: 1965,
    dates: '1909–1965',
    role: 'Healing evangelist who began the post-war healing revival',
  },
  {
    id: 'sumrall',
    name: 'Lester Sumrall',
    born: 1913,
    died: 1996,
    dates: '1913–1996',
    role: 'Pentecostal missionary, pastor and broadcaster',
  },
  {
    id: 'oral-roberts',
    name: 'Oral Roberts',
    born: 1918,
    died: 2009,
    dates: '1918–2009',
    role: 'Healing evangelist, broadcaster and founder of Oral Roberts University',
  },
  {
    id: 'heflin',
    name: 'Ruth Ward Heflin',
    born: 1940,
    died: 2000,
    dates: '1940–2000',
    role: 'Evangelist of Calvary Pentecostal Campground, Ashland, Virginia',
  },
];

export const TIMELINE_EVENTS: TimelineEvent[] = [
  {
    id: 'pentecost',
    year: 30,
    dates: 'c. 30',
    title: 'The resurrection and Pentecost',
    summary:
      'Jesus is crucified under Pontius Pilate and raised; at Pentecost the Spirit is poured out and three thousand are baptised.',
    kind: 'church',
    ref: 'Acts.2',
  },
  {
    id: 'jerusalem-council',
    year: 49,
    dates: 'c. 49',
    title: 'The Council of Jerusalem',
    summary: 'The apostles and elders agree that Gentile believers need not be circumcised.',
    kind: 'council',
    ref: 'Acts.15',
  },
  {
    id: 'nero',
    year: 64,
    to: 68,
    dates: '64–68',
    title: 'Nero’s persecution',
    summary:
      'Blamed for the fire of Rome, Christians are put to death in the city; by tradition Peter and Paul are martyred.',
    kind: 'persecution',
  },
  {
    id: 'fall-jerusalem',
    year: 70,
    dates: '70',
    title: 'The fall of Jerusalem',
    summary: 'Titus takes the city and the Temple is destroyed, as Josephus records.',
    kind: 'world',
    keys: '^pg-josephus-wars$',
  },
  {
    id: 'didache',
    year: 90,
    dates: 'c. 50–120',
    title: 'The Didache',
    summary:
      'The Teaching of the Twelve Apostles, a manual of Christian life, baptism and the Lord’s Supper, rediscovered in 1873.',
    kind: 'church',
    keys: '^(pg-didache|anf-07)$',
  },
  {
    id: 'hermas',
    year: 140,
    dates: 'c. 140',
    title: 'The Shepherd of Hermas',
    summary: 'A book of visions on repentance, widely read in the early church.',
    kind: 'church',
    keys: '^(anf-02|pg-apostolic-fathers)$',
  },
  {
    id: 'apocrypha',
    year: 150,
    to: 300,
    dates: 'c. 150–300',
    title: 'Apocryphal gospels and acts',
    summary:
      'Gospels, acts and letters in the apostles’ names circulate; the church reads them warily and keeps them out of the canon.',
    kind: 'scripture',
    keys: '^anf-08$',
  },
  {
    id: 'polycarp-martyred',
    year: 155,
    dates: 'c. 155',
    title: 'The martyrdom of Polycarp',
    summary: '“Eighty-six years have I served him, and he has done me no wrong.”',
    kind: 'persecution',
    keys: '^(anf-01|pg-apostolic-fathers)$',
  },
  {
    id: 'lyons',
    year: 177,
    dates: '177',
    title: 'The martyrs of Lyons and Vienne',
    summary: 'Blandina and her companions die in the arena; Irenaeus succeeds the martyred bishop.',
    kind: 'persecution',
  },
  {
    id: 'decius',
    year: 250,
    to: 251,
    dates: '250–251',
    title: 'The persecution of Decius',
    summary:
      'The first empire-wide persecution: every citizen must sacrifice. Origen is tortured; many lapse.',
    kind: 'persecution',
  },
  {
    id: 'great-persecution',
    year: 303,
    to: 311,
    dates: '303–311',
    title: 'The Great Persecution',
    summary: 'Under Diocletian churches are destroyed, Scriptures burned and clergy imprisoned.',
    kind: 'persecution',
  },
  {
    id: 'milan',
    year: 313,
    dates: '313',
    title: 'The Edict of Milan',
    summary: 'Constantine and Licinius grant Christians freedom of worship.',
    kind: 'world',
  },
  {
    id: 'nicaea',
    year: 325,
    dates: '325',
    title: 'The Council of Nicaea',
    summary:
      'The first ecumenical council confesses the Son “of one substance with the Father” against Arius.',
    kind: 'council',
    keys: '^(npnf2-14|schaff-creeds1|pg-gwatkin-arian)$',
  },
  {
    id: 'canon',
    year: 367,
    dates: '367',
    title: 'Athanasius lists the New Testament',
    summary: 'His Easter letter names the twenty-seven books of the New Testament as we have them.',
    kind: 'scripture',
    keys: '^npnf2-04$',
  },
  {
    id: 'constantinople',
    year: 381,
    dates: '381',
    title: 'The Council of Constantinople',
    summary:
      'The Nicene Creed is completed, confessing the Holy Spirit “the Lord and giver of life”.',
    kind: 'council',
    keys: '^(npnf2-14|schaff-creeds1)$',
  },
  {
    id: 'vulgate',
    year: 382,
    to: 405,
    dates: '382–405',
    title: 'Jerome’s Vulgate',
    summary: 'Jerome translates the Bible into Latin, the West’s Bible for a thousand years.',
    kind: 'scripture',
  },
  {
    id: 'sack-rome',
    year: 410,
    dates: '410',
    title: 'Alaric sacks Rome',
    summary: 'Pagans blame the Christians; Augustine answers with The City of God.',
    kind: 'world',
    keys: '^pg-augustine-city-\\d$',
  },
  {
    id: 'ephesus',
    year: 431,
    dates: '431',
    title: 'The Council of Ephesus',
    summary: 'Mary is confessed Theotokos, “God-bearer”, against Nestorius.',
    kind: 'council',
    keys: '^npnf2-14$',
  },
  {
    id: 'chalcedon',
    year: 451,
    dates: '451',
    title: 'The Council of Chalcedon',
    summary: 'Christ is one person in two natures, “without confusion, without change”.',
    kind: 'council',
    keys: '^(npnf2-14|schaff-creeds1)$',
  },
  {
    id: 'rome-falls',
    year: 476,
    dates: '476',
    title: 'The end of the Western Empire',
    summary: 'The last emperor in the West is deposed; the church carries learning into a new age.',
    kind: 'world',
  },
  {
    id: 'augustine-canterbury',
    year: 597,
    dates: '597',
    title: 'Augustine’s mission to England',
    summary: 'Sent by Gregory the Great, he baptises King Æthelberht of Kent.',
    kind: 'mission',
  },
  {
    id: 'nicaea-ii',
    year: 787,
    dates: '787',
    title: 'The Second Council of Nicaea',
    summary: 'The seventh and last council the East and West both receive.',
    kind: 'council',
    keys: '^npnf2-14$',
  },
  {
    id: 'schism',
    year: 1054,
    dates: '1054',
    title: 'The Great Schism',
    summary: 'Rome and Constantinople excommunicate each other; East and West part.',
    kind: 'church',
  },
  {
    id: 'wycliffe',
    year: 1382,
    dates: 'c. 1382',
    title: 'The Wycliffe Bible',
    summary:
      'John Wycliffe and his followers translate the whole Bible into English from the Latin.',
    kind: 'scripture',
  },
  {
    id: 'constance',
    year: 1415,
    dates: '1415',
    title: 'Hus burned at Constance',
    summary:
      'Summoned under a safe-conduct, Jan Hus is condemned by the Council of Constance and burned.',
    kind: 'persecution',
    keys: '^pg-hus-letters$',
  },
  {
    id: 'gutenberg',
    year: 1455,
    dates: 'c. 1455',
    title: 'The Gutenberg Bible',
    summary: 'The first great book printed with movable type in Europe.',
    kind: 'scripture',
  },
  {
    id: 'theses',
    year: 1517,
    dates: '1517',
    title: 'The Ninety-five Theses',
    summary: 'Luther challenges the sale of indulgences at Wittenberg; the Reformation begins.',
    kind: 'church',
  },
  {
    id: 'tyndale-nt',
    year: 1526,
    dates: '1526',
    title: 'Tyndale’s New Testament',
    summary: 'The first printed New Testament in English, smuggled into England from Germany.',
    kind: 'scripture',
  },
  {
    id: 'augsburg',
    year: 1530,
    dates: '1530',
    title: 'The Augsburg Confession',
    summary: 'The Lutheran princes present their confession of faith to the emperor at Augsburg.',
    kind: 'council',
    keys: '^(pg-melanchthon-augsburg|schaff-creeds3)$',
  },
  {
    id: 'institutes',
    year: 1536,
    dates: '1536',
    title: 'Calvin’s Institutes',
    summary: 'The first edition of the Reformation’s great summary of doctrine.',
    kind: 'church',
    keys: '^pg-calvin-institutes-\\d$',
  },
  {
    id: 'oxford-martyrs',
    year: 1555,
    to: 1556,
    dates: '1555–1556',
    title: 'The Oxford martyrs',
    summary:
      'Latimer and Ridley are burned at Oxford, Cranmer after them: “We shall this day light such a candle…”',
    kind: 'persecution',
    keys: '^pg-(latimer-sermons|foxe-martyrs)$',
  },
  {
    id: 'scotland',
    year: 1560,
    dates: '1560',
    title: 'The Scottish Reformation',
    summary: 'Parliament adopts the Scots Confession, drawn up by Knox and five others.',
    kind: 'church',
    keys: '^pg-knox-reformation$',
  },
  {
    id: 'kjv',
    year: 1611,
    dates: '1611',
    title: 'The King James Version',
    summary: 'The Authorised Version is published, the English Bible for three centuries.',
    kind: 'scripture',
    keys: '^eng-kjv$',
  },
  {
    id: 'westminster',
    year: 1646,
    dates: '1646',
    title: 'The Westminster Confession',
    summary: 'The Westminster Assembly completes its confession of faith and catechisms.',
    kind: 'council',
    keys: '^schaff-creeds3$',
  },
  {
    id: 'pilgrim',
    year: 1678,
    dates: '1678',
    title: 'The Pilgrim’s Progress',
    summary: 'Bunyan’s allegory, begun in Bedford gaol, is published.',
    kind: 'church',
    keys: '^(pg-)?bunyan-pilgrim$',
  },
  {
    id: 'holy-club',
    year: 1729,
    dates: '1729',
    title: 'The Holy Club at Oxford',
    summary:
      'Charles and John Wesley and their friends meet for prayer and study, mocked as “Methodists”.',
    kind: 'revival',
    keys: '^pg-tyerman-oxford-methodists$',
  },
  {
    id: 'northampton',
    year: 1734,
    to: 1735,
    dates: '1734–1735',
    title: 'Revival at Northampton',
    summary:
      'Under Jonathan Edwards’ preaching the town is awakened; his account spreads the news.',
    kind: 'revival',
  },
  {
    id: 'aldersgate',
    year: 1738,
    dates: '1738',
    title: 'Wesley’s heart “strangely warmed”',
    summary: 'At a meeting in Aldersgate Street, London, John Wesley finds assurance of faith.',
    kind: 'revival',
  },
  {
    id: 'whitefield-america',
    year: 1739,
    to: 1741,
    dates: '1739–1741',
    title: 'Whitefield in America',
    summary:
      'The Great Awakening reaches its height as Whitefield preaches from Georgia to New England.',
    kind: 'revival',
    keys: '^pg-ryle-whitefield$',
  },
  {
    id: 'carey',
    year: 1792,
    dates: '1792',
    title: 'William Carey and the Baptist Missionary Society',
    summary:
      '“Expect great things from God; attempt great things for God.” The modern missionary movement begins.',
    kind: 'mission',
    keys: '^pg-carey-enquiry$',
  },
  {
    id: 'cane-ridge',
    year: 1801,
    dates: '1801',
    title: 'The Cane Ridge camp meeting',
    summary:
      'Thousands camp for a week in Kentucky; the Second Great Awakening sweeps the frontier and sends out the circuit riders.',
    kind: 'revival',
    keys: '^ia-cartwright-',
  },
  {
    id: 'haystack',
    year: 1806,
    dates: '1806',
    title: 'The Haystack Prayer Meeting',
    summary:
      'Five Williams College students, sheltering from a storm, pledge themselves to foreign missions; American missions begin.',
    kind: 'mission',
  },
  {
    id: 'judson-burma',
    year: 1812,
    to: 1813,
    dates: '1812–1813',
    title: 'The Judsons sail for the East',
    summary: 'Adoniram and Ann Judson reach Burma, where he spends nearly forty years.',
    kind: 'mission',
    keys: '^pg-judson-life$',
  },
  {
    id: 'second-awakening',
    year: 1800,
    to: 1840,
    dates: 'c. 1800–1840',
    title: 'The Second Great Awakening',
    summary: 'Camp meetings and revivals sweep the American frontier and colleges.',
    kind: 'revival',
  },
  {
    id: 'rochester',
    year: 1830,
    to: 1831,
    dates: '1830–1831',
    title: 'Finney at Rochester',
    summary: 'Six months of meetings change a city; the “new measures” of revival spread.',
    kind: 'revival',
    keys: '^finney-revivals$',
  },
  {
    id: 'muller-orphans',
    year: 1836,
    dates: '1836',
    title: 'Müller opens his first orphan house',
    summary: 'In Bristol, supported by prayer alone.',
    kind: 'mission',
    keys: '^pg-muller-narrative-\\d$',
  },
  {
    id: 'dundee',
    year: 1839,
    dates: '1839',
    title: 'Revival at Dundee and Kilsyth',
    summary: 'While M’Cheyne is in Palestine, revival breaks out under William Chalmers Burns.',
    kind: 'revival',
    keys: '^pg-bonar-mcheyne$',
  },
  {
    id: 'prayer-revival',
    year: 1857,
    to: 1858,
    dates: '1857–1858',
    title: 'The Prayer Meeting Revival',
    summary: 'Noon prayer meetings in New York spread across America and on to Ulster.',
    kind: 'revival',
  },
  {
    id: 'cim',
    year: 1865,
    dates: '1865',
    title: 'The China Inland Mission',
    summary: 'Hudson Taylor founds a mission to take the gospel to China’s interior.',
    kind: 'mission',
    keys: '^pg-taylor-',
  },
  {
    id: 'moody-britain',
    year: 1873,
    to: 1875,
    dates: '1873–1875',
    title: 'Moody and Sankey in Britain',
    summary: 'Two years of meetings in Scotland, Ireland and England reach millions.',
    kind: 'revival',
  },
  {
    id: 'keswick',
    year: 1875,
    dates: '1875',
    title: 'The first Keswick Convention',
    summary: 'A convention “for the promotion of practical holiness” begins in the Lake District.',
    kind: 'revival',
  },
  {
    id: 'welsh-revival',
    year: 1904,
    to: 1905,
    dates: '1904–1905',
    title: 'The Welsh Revival',
    summary: 'A hundred thousand are converted in Wales in a year.',
    kind: 'revival',
    keys: '^ia-(welsh-revival-eyewitnesses|stead-welsh-revival|morgan-welsh-revival)$',
  },
  {
    id: 'azusa',
    year: 1906,
    dates: '1906',
    title: 'The Azusa Street Revival',
    summary:
      'Meetings in Los Angeles under William Seymour spread Pentecostalism around the world.',
    kind: 'revival',
    keys: '^ia-mcpherson-this-is-that$',
  },
  {
    id: 'healing-revival',
    year: 1947,
    to: 1958,
    dates: '1947–1958',
    title: 'The healing revival',
    summary:
      'Branham, Oral Roberts and others hold healing campaigns in tents across America; Bosworth, then in his seventies, joins Branham.',
    kind: 'revival',
    keys: '^ia-bosworth-',
  },
  {
    id: 'edinburgh',
    year: 1910,
    dates: '1910',
    title: 'The Edinburgh Missionary Conference',
    summary: 'Twelve hundred delegates plan “the evangelisation of the world in this generation”.',
    kind: 'mission',
  },
  {
    id: 'fundamentals',
    year: 1910,
    to: 1915,
    dates: '1910–1915',
    title: 'The Fundamentals',
    summary:
      'Ninety essays defending the historic faith are sent free to pastors and missionaries.',
    kind: 'church',
    keys: '^pg-torrey-fundamentals$',
  },
];

/** The first year in a date like 'c. 397–400' or '1904 (sermons 1731–1758)'. */
export function firstYear(date: string | null | undefined): number | null {
  const m = date ? /\d{1,4}/.exec(date) : null;
  return m ? Number(m[0]) : null;
}

/** The era a year falls in. */
export function eraOf(year: number): TimelineEra {
  return (
    TIMELINE_ERAS.find((e) => year >= e.from && year < e.to) ??
    (year < 30 ? TIMELINE_ERAS[0] : TIMELINE_ERAS[TIMELINE_ERAS.length - 1]) ??
    (TIMELINE_ERAS[0] as TimelineEra)
  );
}

/**
 * A person's floruit, the year they are placed at: forty, or their death if
 * that came sooner. Writers are shown when they wrote, not when they were born.
 */
export function floruit(p: TimelinePerson): number {
  return Math.min(p.born + 40, p.died);
}

/** A book in the library, as far as the timeline needs to know it. */
export interface TimelineBook {
  catalogue_key?: string | null;
  author?: string | null;
}

const cache = new Map<string, RegExp>();
const re = (src: string) => {
  let r = cache.get(src);
  if (!r) {
    r = new RegExp(src);
    cache.set(src, r);
  }
  return r;
};

/** Whether a person wrote a book: by its catalogue key, or by the author the library gives it. */
export function wrote(p: TimelinePerson, b: TimelineBook): boolean {
  if (p.keys && b.catalogue_key && re(p.keys).test(b.catalogue_key)) return true;
  const author = b.author?.trim();
  return !!author && [p.name, ...(p.authors ?? [])].includes(author);
}

/** Whether a book is about a person (a life of them, or their controversy). */
export function isAbout(p: TimelinePerson, b: TimelineBook): boolean {
  return !!p.about && !!b.catalogue_key && re(p.about).test(b.catalogue_key);
}

/** Whether a book concerns an event. */
export function concerns(ev: TimelineEvent, b: TimelineBook): boolean {
  return !!ev.keys && !!b.catalogue_key && re(ev.keys).test(b.catalogue_key);
}

/** When a person wrote a book, where the timeline knows better than the catalogue. */
export function writtenWhen(p: TimelinePerson, b: TimelineBook): string | null {
  if (!b.catalogue_key) return null;
  return p.works?.find((w) => re(w.keys).test(b.catalogue_key as string))?.written ?? null;
}

/** The people and events a book belongs with on the timeline. */
export function timelineFor(b: TimelineBook): {
  people: TimelinePerson[];
  events: TimelineEvent[];
} {
  return {
    people: TIMELINE_PEOPLE.filter((p) => wrote(p, b) || isAbout(p, b)),
    events: TIMELINE_EVENTS.filter((ev) => concerns(ev, b)),
  };
}
