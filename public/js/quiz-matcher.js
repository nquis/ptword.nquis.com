(function (root) {
  'use strict';

  const EXTRA_SYNONYMS = {
    ser: ['olmak', 'be'],
    estar: ['olmak', 'bulunmak', 'be'],
    ter: ['sahip olmak', 'var', 'have', 'own'],
    haver: ['var olmak', 'var', 'bulunmak', 'exist', 'there is', 'there are'],
    morar: ['oturmak', 'ikamet etmek', 'yaşamak', 'live', 'reside'],
    viver: ['yaşamak', 'oturmak', 'live'],
    chamar_se: ['adı olmak', 'ismi olmak', 'adlandırılmak', 'be called', 'named'],
    poder: ['yapabilmek', 'ebilmek', 'abilmek', 'can', 'be able', 'be able to', 'may'],
    dever: ['gerekmek', 'meli', 'malı', 'borçlu olmak', 'must', 'should', 'owe'],
    precisar: ['ihtiyaç duymak', 'ihtiyacı olmak', 'gerek duymak', 'need'],
    gostar: ['sevmek', 'hoşlanmak', 'beğenmek', 'like', 'enjoy'],
    adorar: ['bayılmak', 'çok sevmek', 'adore', 'love'],
    detestar: ['nefret etmek', 'hiç sevmemek', 'sevmemek', 'hate', 'detest'],
    perceber: ['anlamak', 'fark etmek', 'understand', 'realize', 'notice'],
    compreender: ['anlamak', 'kavramak', 'understand', 'comprehend'],
    achar: ['sanmak', 'düşünmek', 'bulmak', 'think', 'find', 'suppose'],
    falar: ['konuşmak', 'speak', 'talk'],
    dizer: ['söylemek', 'demek', 'say', 'tell'],
    olhar: ['bakmak', 'look', 'look at'],
    ver: ['görmek', 'izlemek', 'see', 'watch'],
    ouvir: ['duymak', 'dinlemek', 'hear', 'listen', 'listen to'],
    comer: ['yemek', 'yemek yemek', 'eat'],
    beber: ['içmek', 'drink'],
    tomar: ['almak', 'içmek', 'duş almak', 'take', 'have'],
    levar: ['götürmek', 'taşımak', 'take', 'carry'],
    trazer: ['getirmek', 'bring'],
    ir_se_embora: ['çekip gitmek', 'ayrılmak', 'gitmek', 'leave', 'go away'],
    passar_a_ferro: ['ütü yapmak', 'ütülemek', 'iron'],
    aspirar: ['süpürmek', 'elektrik süpürgesiyle süpürmek', 'vacuum'],
    telefonar: ['telefon etmek', 'telefon açmak', 'aramak', 'phone', 'call'],
    almocar: ['öğle yemeği yemek', 'öğle yemeği', 'have lunch', 'lunch', 'eat lunch'],
    jantar: ['akşam yemeği yemek', 'akşam yemeği', 'have dinner', 'dinner', 'eat dinner'],
    acordar: ['uyanmak', 'wake up', 'wake'],
    levantar_se: ['kalkmak', 'ayağa kalkmak', 'get up', 'stand up'],
    deitar_se: ['yatmak', 'uzanmak', 'go to bed', 'lie down'],
    sentar_se: ['oturmak', 'sit', 'sit down'],
    chover: ['yağmur yağmak', 'yağmak', 'rain'],
    nevar: ['kar yağmak', 'snow'],
    doer: ['ağrımak', 'acımak', 'hurt', 'ache'],
    apetecer: ['canı çekmek', 'istemek', 'feel like', 'crave'],
    fazer: ['yapmak', 'etmek', 'do', 'make'],
    dar: ['vermek', 'give'],
    por: ['koymak', 'yerleştirmek', 'put', 'place'],
    ir: ['gitmek', 'go'],
    vir: ['gelmek', 'come'],
    ir_buscar: ['gidip almak', 'almak', 'fetch', 'pick up', 'go get'],
    levantar_voo: ['havalanmak', 'kalkmak', 'take off'],
    aterrar: ['iniş yapmak', 'inmek', 'land'],
    conduzir: ['araba sürmek', 'sürmek', 'kullanmak', 'drive'],
    calcar: ['giymek', 'ayakkabı giymek', 'put on', 'put on shoes'],
    descalcar: ['çıkarmak', 'ayakkabı çıkarmak', 'take off', 'take off shoes'],
    emagrecer: ['zayıflamak', 'kilo vermek', 'lose weight'],
    fumar: ['sigara içmek', 'smoke'],
    chumbar: ['sınavdan kalmak', 'kalmak', 'fail', 'fail an exam'],
    casar: ['evlenmek', 'marry', 'get married'],
    divorciar_se: ['boşanmak', 'divorce', 'get divorced'],
    apaixonar_se: ['aşık olmak', 'fall in love'],
    reformar_se: ['emekli olmak', 'retire'],
    lembrar_se: ['hatırlamak', 'remember'],
    esquecer_se: ['unutmak', 'forget'],
    preocupar_se: ['endişelenmek', 'merak etmek', 'worry'],
    importar_se: ['umursamak', 'sakıncası olmak', 'mind', 'care'],
    encontrar_se: ['buluşmak', 'meet', 'meet up'],
    despedir_se: ['vedalaşmak', 'hoşça kal demek', 'say goodbye'],
    divertir_se: ['eğlenmek', 'have fun', 'enjoy oneself'],
    sentir_se: ['hissetmek', 'feel'],
    perder_se: ['kaybolmak', 'get lost'],
    mudar_se: ['taşınmak', 'move', 'move house'],
    vestir_se: ['giyinmek', 'get dressed'],
    despir_se: ['soyunmak', 'get undressed'],
  };

  function lowerTR(str) {
    return String(str || '').toLocaleLowerCase('tr-TR').trim();
  }

  function cleanBasic(str) {
    return lowerTR(str)
      .replace(/[.,!?;:'"()[\]]+/g, ' ')
      .replace(/^\s*-\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function foldDiacritics(str) {
    return cleanBasic(str)
      .replace(/ç/g, 'c')
      .replace(/ğ/g, 'g')
      .replace(/[ıi̇]/g, 'i')
      .replace(/ö/g, 'o')
      .replace(/ş/g, 's')
      .replace(/ü/g, 'u')
      .replace(/[áàâãä]/g, 'a')
      .replace(/[éèêë]/g, 'e')
      .replace(/[íìîï]/g, 'i')
      .replace(/[óòôõ]/g, 'o')
      .replace(/[úùû]/g, 'u')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Optimal String Alignment (Damerau-Levenshtein) distance with early cutoff
  function damerauDistance(a, b) {
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > 2) return 3;
    const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
    for (let i = 0; i <= la; i++) dp[i][0] = i;
    for (let j = 0; j <= lb; j++) dp[0][j] = j;
    for (let i = 1; i <= la; i++) {
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let val = Math.min(
          dp[i - 1][j] + 1,      // deletion
          dp[i][j - 1] + 1,      // insertion
          dp[i - 1][j - 1] + cost // substitution
        );
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          val = Math.min(val, dp[i - 2][j - 2] + 1); // transposition
        }
        dp[i][j] = val;
      }
    }
    return dp[la][lb];
  }

  function isSingleTransposition(a, b) {
    if (a.length !== b.length || a.length < 4) return false;
    const diffs = [];
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) diffs.push(i);
    }
    return (
      diffs.length === 2 &&
      diffs[1] === diffs[0] + 1 &&
      a[diffs[0]] === b[diffs[1]] &&
      a[diffs[1]] === b[diffs[0]]
    );
  }

  function splitTopLevel(str) {
    // Split by / or , only when OUTSIDE parentheses so "(yer/kişi)" stays intact
    const parts = [];
    let cur = '';
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '(') depth++;
      else if (ch === ')' && depth > 0) depth--;
      if (depth === 0 && (ch === '/' || ch === ',')) {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function expandField(raw, lang) {
    const out = [];
    const chunks = splitTopLevel(raw || '');
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const noParen = c.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
      const withParenText = c.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();

      const variants = new Set();
      if (noParen) variants.add(noParen);
      if (withParenText && withParenText !== noParen) variants.add(withParenText);

      // Handle English "to ..." optional prefix and "to be called / named"
      if (lang === 'en') {
        Array.from(variants).forEach((v) => {
          const low = v.toLowerCase();
          if (low.startsWith('to ')) {
            const bare = v.slice(3).trim();
            if (bare) variants.add(bare);
          } else if (v) {
            variants.add('to ' + v);
          }
        });
      }

      variants.forEach((v) => {
        const basic = cleanBasic(v);
        const folded = foldDiacritics(v);
        if (folded.length >= 2) {
          out.push({ basic, folded, lang });
        }
      });
    }
    return out;
  }

  function extractAcceptedAnswers(verb) {
    const seen = new Map(); // folded -> { basic, folded, lang }
    const add = (item) => {
      if (!item || !item.folded || item.folded.length < 2) return;
      if (!seen.has(item.folded)) {
        seen.set(item.folded, item);
      }
    };

    expandField(verb.tr, 'tr').forEach(add);
    expandField(verb.en, 'en').forEach(add);

    const extras = EXTRA_SYNONYMS[verb.slug] || [];
    for (let i = 0; i < extras.length; i++) {
      const e = extras[i];
      const basic = cleanBasic(e);
      const folded = foldDiacritics(e);
      // Guess language crudely for metadata only
      const isAsciiEn = /^[a-z ]+$/.test(basic) && (
        basic.startsWith('to ') ||
        ['be', 'have', 'own', 'exist', 'there is', 'there are', 'live', 'reside',
         'can', 'may', 'must', 'should', 'owe', 'need', 'like', 'enjoy', 'adore',
         'love', 'hate', 'detest', 'understand', 'realize', 'notice', 'comprehend',
         'think', 'find', 'suppose', 'speak', 'talk', 'say', 'tell', 'look', 'watch',
         'see', 'hear', 'listen', 'eat', 'drink', 'take', 'carry', 'bring', 'leave',
         'go', 'come', 'iron', 'vacuum', 'phone', 'call', 'lunch', 'dinner', 'wake',
         'sit', 'rain', 'snow', 'hurt', 'ache', 'crave', 'do', 'make', 'give', 'put',
         'place', 'fetch', 'land', 'drive', 'smoke', 'fail', 'marry', 'divorce',
         'retire', 'remember', 'forget', 'worry', 'mind', 'care', 'meet', 'feel',
         'move'].some((w) => basic === w || basic.startsWith(w + ' '))
      );
      add({ basic, folded, lang: isAsciiEn ? 'en' : 'tr' });
    }

    return Array.from(seen.values());
  }

  function createMatcher(verbs) {
    const candidatesById = new Map();
    // Map folded meaning -> Set of verb IDs that accept it exactly (collision guard for typo matching!)
    const globalMeaningOwners = new Map();

    for (let i = 0; i < verbs.length; i++) {
      const v = verbs[i];
      const cands = extractAcceptedAnswers(v);
      candidatesById.set(v.id, cands);
      for (let j = 0; j < cands.length; j++) {
        const f = cands[j].folded;
        if (!globalMeaningOwners.has(f)) globalMeaningOwners.set(f, new Set());
        globalMeaningOwners.get(f).add(v.id);
      }
    }

    function evaluate(verb, rawInput) {
      const basicIn = cleanBasic(rawInput);
      const foldedIn = foldDiacritics(rawInput);

      if (!foldedIn || foldedIn.length < 2) {
        return { correct: false, matchKind: 'empty', matchedLang: null };
      }

      const cands = candidatesById.get(verb.id) || extractAcceptedAnswers(verb);

      // 1. Exact case-folded match (including exact Turkish diacritics)
      for (let i = 0; i < cands.length; i++) {
        if (cands[i].basic === basicIn) {
          return { correct: true, matchKind: 'exact', matchedLang: cands[i].lang };
        }
      }

      // 2. Diacritic-forgiving exact match (e.g. "yasamak" -> "yaşamak", "calismak" -> "çalışmak")
      for (let i = 0; i < cands.length; i++) {
        if (cands[i].folded === foldedIn) {
          return { correct: true, matchKind: 'ascii', matchedLang: cands[i].lang };
        }
      }

      // 3. Collision guard: if the typed answer is an EXACT valid meaning of some OTHER verb
      //    (e.g. typing "yatmak" for Fazer/"yapmak" or "almak" for Ser/"olmak"), NEVER accept as typo!
      const owners = globalMeaningOwners.get(foldedIn);
      if (owners && !owners.has(verb.id)) {
        return { correct: false, matchKind: 'wrong', matchedLang: null };
      }

      // 4. Smart 1-character typo tolerance (Damerau-Levenshtein <= 1):
      //    - Single adjacent transposition (otrumak <-> oturmak) allowed for length >= 4
      //    - Single insertion/deletion (otrmak <-> oturmak) allowed for length >= 5
      //    - Single substitution (haturlamak <-> hatirlamak) allowed for length >= 6
      for (let i = 0; i < cands.length; i++) {
        const cf = cands[i].folded;
        if (isSingleTransposition(foldedIn, cf)) {
          return { correct: true, matchKind: 'typo', matchedLang: cands[i].lang };
        }
        const minLen = Math.min(foldedIn.length, cf.length);
        if (minLen >= 5 && damerauDistance(foldedIn, cf) === 1) {
          const sameLen = foldedIn.length === cf.length;
          if (!sameLen || minLen >= 6) {
            return { correct: true, matchKind: 'typo', matchedLang: cands[i].lang };
          }
        }
      }

      return { correct: false, matchKind: 'wrong', matchedLang: null };
    }

    function getHintLetter(verb) {
      const primary = (verb.tr || '').split('/')[0].replace(/\([^)]*\)/g, '').trim();
      const first = primary ? primary.charAt(0).toLocaleUpperCase('tr-TR') : '';
      const words = primary.split(/\s+/).filter(Boolean);
      if (!first) return '';
      return words.length > 1
        ? `${first}… (${words.length} kelime)`
        : `${first}… (${primary.length} harf)`;
    }

    return {
      evaluate,
      extractAcceptedAnswers,
      getHintLetter,
      foldDiacritics
    };
  }

  const api = { createMatcher, extractAcceptedAnswers, foldDiacritics, damerauDistance };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.PTQuizMatcher = api;
})(typeof window !== 'undefined' ? window : globalThis);
