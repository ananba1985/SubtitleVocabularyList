//! Local, deterministic questions. Personal sentences are never kept in the dictionary cache.
use super::{AppError, AssessmentAudio, BankItem, FrequencyTarget, GeneratedTarget, Store, digest};
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

const VERSION: &str = "local-context-v1";

struct Term {
    gloss: String,
    pos: String,
    senses: String,
    collocation: Option<(usize, String, String)>,
}

#[derive(Default)]
pub(crate) struct Dictionary {
    terms: HashMap<String, Term>,
    options: HashMap<String, Vec<String>>,
}

fn chinese(text: &str) -> bool {
    text.chars().all(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
}

fn agrees(pos: &str, gloss: &str, senses: &str) -> bool {
    let tags: &[&str] = match pos {
        "NOUN" => &["n"],
        "VERB" => &["v", "vi", "vt"],
        "ADJ" => &["a", "adj"],
        "ADV" => &["adv"],
        _ => return false,
    };
    senses.lines().any(|line| {
        line.split_once(". ").is_some_and(|(tag, definitions)| {
            tags.contains(&tag)
                && definitions.split([',', '，', ';', '；', '、']).any(|part| {
                    let s = part.trim().trim_end_matches('的');
                    s == gloss.trim_end_matches('的')
                })
        })
    })
}

impl Dictionary {
    fn load(root: &Path) -> Result<Self, AppError> {
        let ec_path = root.join("dictionaries/ecdict.sqlite3");
        if !ec_path.is_file() {
            return Ok(Self::default());
        }
        let base = Connection::open_with_flags(
            root.join("dictionaries/base.sqlite3"),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        let ec = Connection::open_with_flags(ec_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let mut dict = Self::default();
        // The Google list includes proper names and website fragments. Require
        // independent general-frequency evidence for the word and its partners.
        let mut ranks = HashMap::new();
        let mut defs = ec.prepare(
            "SELECT meaning,rank FROM dictionary_entries WHERE word=? AND rank BETWEEN 1 AND 10000",
        )?;
        let mut words =
            base.prepare("SELECT word,meaning,pos FROM dictionary_entries ORDER BY rank,word")?;
        let mut rows = words.query([])?;
        while let Some(row) = rows.next()? {
            let word: String = row.get(0)?;
            let gloss: String = row.get(1)?;
            let Some((senses, rank)) = defs
                .query_row([&word], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, usize>(1)?))
                })
                .optional()?
            else {
                continue;
            };
            ranks.insert(word.clone(), rank);
            if word.len() < 3
                || !word.bytes().all(|c| c.is_ascii_lowercase())
                || !(2..=7).contains(&gloss.chars().count())
                || !chinese(&gloss)
            {
                continue;
            }
            let pos: String = row.get(2)?;
            if !agrees(&pos, &gloss, &senses) {
                continue;
            }
            dict.options
                .entry(pos.clone())
                .or_default()
                .push(gloss.clone());
            dict.terms.insert(
                word,
                Term {
                    gloss,
                    pos,
                    senses,
                    collocation: None,
                },
            );
        }
        // Only keep short bilingual expressions made entirely of words in the
        // frequency dictionary. Prefer common partner words, not technical labels.
        let mut pair_rank = base.prepare(
            "SELECT rank FROM frequency_targets
             WHERE catalog_id=(SELECT id FROM frequency_catalogs WHERE kind='phrase')
             AND lexeme_key=? AND text=? LIMIT 1",
        )?;
        let mut phrases = ec.prepare(
            "SELECT word,meaning FROM dictionary_entries WHERE word LIKE '% %'
             AND length(word)<=36 AND meaning GLOB '[一-鿿]*' AND length(meaning)<=36",
        )?;
        let mut rows = phrases.query([])?;
        while let Some(row) = rows.next()? {
            let text = row.get_ref(0)?.as_str().unwrap_or_default();
            let raw = row.get_ref(1)?.as_str().unwrap_or_default();
            let translation = raw
                .split([',', '，', ';', '；', '\n'])
                .next()
                .unwrap_or("")
                .trim();
            if !chinese(translation) || !(3..=12).contains(&translation.chars().count()) {
                continue;
            }
            let words = text.split(' ').collect::<Vec<_>>();
            if !(2..=4).contains(&words.len()) || !words.iter().all(|w| ranks.contains_key(*w)) {
                continue;
            }
            // A ranked pair is a preference among already attested translations,
            // never enough on its own to make a phrase or supply its meaning.
            let cost = pair_rank
                .query_row([text, text], |r| r.get::<_, usize>(0))
                .optional()?
                .unwrap_or_else(|| 1_000_000 + words.iter().map(|w| ranks[*w]).sum::<usize>());
            for &word in &words {
                let Some(term) = dict.terms.get_mut(word) else {
                    continue;
                };
                if translation == term.gloss
                    || !translation.contains(&term.gloss)
                    || words.iter().filter(|&&w| w == word).count() != 1
                    || term
                        .collocation
                        .as_ref()
                        .is_some_and(|(best, old, _)| (*best, old.as_str()) <= (cost, text))
                {
                    continue;
                }
                term.collocation = Some((cost, text.into(), translation.into()));
            }
        }
        Ok(dict)
    }

    fn distractors(&self, term: &Term, rank: usize, translation: &str) -> Vec<String> {
        let pool = &self.options[&term.pos];
        let mut choices = vec![];
        let len = term.gloss.chars().count();
        for candidate in pool
            .iter()
            .cycle()
            .skip((rank * 37) % pool.len())
            .take(pool.len())
        {
            if candidate.chars().count().abs_diff(len) > 1
                || term.senses.contains(candidate)
                || translation.contains(candidate)
                || candidate.contains(&term.gloss)
                || choices
                    .iter()
                    .any(|other: &String| candidate.contains(other) || other.contains(candidate))
            {
                continue;
            }
            choices.push(candidate.clone());
            if choices.len() == 3 {
                break;
            }
        }
        choices
    }
}

// A usable sentence must have one whole-word blank and a concordant Chinese
// translation. Never splice the answer out of another word or a contraction.
fn blank(sentence: &str, word: &str) -> Option<String> {
    let boundary = |c: char| !c.is_ascii_alphabetic() && !matches!(c, '\'' | '’' | '-');
    let lower = sentence.to_ascii_lowercase();
    let mut matches = lower.match_indices(word).filter(|(i, _)| {
        lower[..*i].chars().next_back().is_none_or(boundary)
            && lower[*i + word.len()..].chars().next().is_none_or(boundary)
    });
    let (start, _) = matches.next()?;
    if matches.next().is_some() {
        return None;
    }
    Some(format!(
        "{}___{}",
        &sentence[..start],
        &sentence[start + word.len()..]
    ))
}

fn sentences(
    c: &Connection,
    dict: &Dictionary,
    targets: &[FrequencyTarget],
) -> Result<HashMap<String, (String, String)>, AppError> {
    let wanted = targets
        .iter()
        .map(|t| t.text.as_str())
        .collect::<HashSet<_>>();
    let mut chosen = HashMap::new();
    // Translated subtitles and saved examples. Only the selected pair goes
    // into a test snapshot. No source title, file path or model settings.
    let mut q=c.prepare("SELECT sentence,translation FROM sentence_translations
        WHERE length(sentence) BETWEEN 12 AND 140 AND length(translation) BETWEEN 4 AND 100
        UNION ALL
        SELECT e.text,ee.context_meaning FROM examples e JOIN entry_examples ee ON ee.example_id=e.id
        WHERE e.archived=0 AND length(e.text) BETWEEN 12 AND 140 AND length(ee.context_meaning) BETWEEN 4 AND 100")?;
    let mut rows = q.query([])?;
    while let Some(row) = rows.next()? {
        let sentence = row.get_ref(0)?.as_str().unwrap_or_default().trim();
        let translation = row.get_ref(1)?.as_str().unwrap_or_default().trim();
        if !sentence.ends_with(['.', '!', '?'])
            || sentence.split_whitespace().count() < 4
            || !sentence
                .chars()
                .all(|ch| ch.is_ascii_alphabetic() || " ,.!?'’".contains(ch))
            || translation
                .chars()
                .any(|ch| ch.is_ascii_alphanumeric() || ch.is_control())
        {
            continue;
        }
        let lower = sentence.to_ascii_lowercase();
        for word in lower.split(|ch: char| !ch.is_ascii_alphabetic()) {
            if !wanted.contains(word) || chosen.contains_key(word) {
                continue;
            }
            let Some(term) = dict.terms.get(word) else {
                continue;
            };
            if translation.chars().count() >= term.gloss.chars().count() + 2
                && translation.contains(&term.gloss)
                && blank(sentence, word).is_some()
            {
                chosen.insert(
                    word.to_owned(),
                    (sentence.to_owned(), translation.to_owned()),
                );
            }
        }
    }
    Ok(chosen)
}

fn word_question(
    target: &FrequencyTarget,
    dict: &Dictionary,
    local: &HashMap<String, (String, String)>,
) -> Option<GeneratedTarget> {
    let term = dict.terms.get(&target.text)?;
    let (sentence, translation, source) = if let Some((s, t)) = local.get(&target.text) {
        (s, t, "本地例句或字幕")
    } else {
        let (_, s, t) = term.collocation.as_ref()?;
        (s, t, "ECDICT 搭配")
    };
    let gap = blank(sentence, &target.text)?;
    let pos = match term.pos.as_str() {
        "NOUN" => "名词",
        "ADJ" => "形容词",
        "VERB" => "动词",
        "ADV" => "副词",
        _ => return None,
    };
    let distractors = dict.distractors(term, target.rank, translation);
    Some(GeneratedTarget {
        id: target.rank,
        meaning: term.gloss.clone(),
        sentence: sentence.clone(),
        translation: translation.clone(),
        cloze: format!(
            "{gap}\n填入表示「{}」的单词（{} 个字母）",
            term.gloss,
            target.text.len()
        ),
        accepted_answers: vec![target.text.clone()],
        distractors,
        notes: format!(
            "本题考查 {} 的{}用法，意为“{}”。语境来自{}。",
            target.text, pos, term.gloss, source
        ),
    })
}

fn phrase_question(
    target: &FrequencyTarget,
    seeds: &std::collections::BTreeMap<String, serde_json::Value>,
) -> Option<GeneratedTarget> {
    let seed = seeds.get(&target.text)?;
    if target.seed.as_ref() != Some(seed) {
        return None;
    }
    let sentence = seed["sentence"].as_str()?;
    let translation = seed["translation"].as_str()?;
    let meaning = seed["meaning"].as_str()?;
    let gap = blank(sentence, &target.text)?;
    let distractors = seeds
        .values()
        .filter_map(|v| v["meaning"].as_str())
        .cycle()
        .skip(target.rank % seeds.len())
        .take(seeds.len())
        .filter(|m| !meaning.split('；').any(|s| m.contains(s)))
        .take(3)
        .map(str::to_owned)
        .collect();
    Some(GeneratedTarget {
        id: target.rank,
        meaning: meaning.into(),
        sentence: sentence.into(),
        translation: translation.into(),
        cloze: format!(
            "{gap}\n填入表示「{meaning}」的短语（{} 个单词）",
            target.text.split_whitespace().count()
        ),
        accepted_answers: vec![target.text.clone()],
        distractors,
        notes: format!("这里的 {} 是一个整体，表示“{}”。", target.text, meaning),
    })
}

pub(crate) fn voice(c: &Connection) -> Result<Option<String>, AppError> {
    let configured: String = c
        .query_row(
            "SELECT coalesce(json_extract(value_json,'$.systemVoice'),'')
         FROM settings WHERE key='application'",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default();
    Ok(crate::speech::voices()
        .unwrap_or_default()
        .into_iter()
        .find(|v| configured.is_empty() || v.id == configured)
        .map(|v| v.id))
}

pub(crate) fn questions(
    store: &Store,
    c: &Connection,
    targets: &[FrequencyTarget],
    types: &[String],
    voice: Option<&str>,
) -> Result<Vec<BankItem>, AppError> {
    let Some(first) = targets.first() else {
        return Ok(vec![]);
    };
    let base = store.base_dictionary()?;
    let empty = Dictionary::default();
    let mut local = HashMap::new();
    let mut phrases = std::collections::BTreeMap::new();
    let dictionary = if first.kind == "word" {
        let dictionary = base
            .assessment
            .get_or_init(|| Dictionary::load(store.root()))
            .as_ref()
            .map_err(Clone::clone)?;
        if dictionary.terms.is_empty() {
            return Ok(vec![]);
        }
        local = sentences(c, dictionary, targets)?;
        dictionary
    } else {
        phrases = serde_json::from_str(include_str!("../../resources/assessment-phrases.json"))?;
        &empty
    };
    let mut items = vec![];
    for target in targets {
        let generated = if target.kind == "word" {
            word_question(target, dictionary, &local)
        } else {
            phrase_question(target, &phrases)
        };
        let Some(generated) = generated else { continue };
        for (kind, mut content) in generated.questions(target, types, VERSION) {
            if kind != "cloze" && generated.distractors.len() != 3 {
                continue;
            }
            if kind == "recognition" {
                content.prompt = format!(
                    "{}\n这里的 {} 是什么意思？",
                    content.sentence, content.target
                );
            }
            if kind == "listening" {
                let Some(voice) = voice else { continue };
                let text = format!("{}. {}", content.target, content.sentence);
                // As with synced system speech, the immutable reference is resolved
                // on demand. The local cache independently verifies the actual WAV.
                let key = digest(&serde_json::to_vec(&(VERSION, "speech", voice, &text))?);
                content.audio = Some(AssessmentAudio {
                    kind: "system".into(),
                    relative_path: String::new(),
                    sha256: key,
                    text,
                    voice_id: voice.into(),
                    asset_id: None,
                });
            }
            content.validate(&kind, false, store.root())?;
            items.push(BankItem {
                id: digest(&serde_json::to_vec(&(
                    &target.catalog_id,
                    &target.lexeme_key,
                    &kind,
                    &content,
                ))?),
                bank_id: VERSION.into(),
                catalog_id: target.catalog_id.clone(),
                target_rank: target.rank,
                target_key: target.target_key.clone(),
                lexeme_key: target.lexeme_key.clone(),
                kind: target.kind.clone(),
                sense_key: digest(content.meaning.as_bytes()),
                question_type: kind,
                revision: 1,
                state: "approved".into(),
                content,
                review_note: String::new(),
                reviewed_at: None,
            });
        }
    }
    Ok(items)
}
