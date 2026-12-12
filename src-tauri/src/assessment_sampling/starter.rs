use super::{AppError, BankItem, FrequencyCatalog, QuestionDraft, digest};
use crate::assessment_bank::{Choice, FrequencyTarget};
use std::{collections::HashMap, path::Path};

const SOURCE: &str = "7af875be3cd4907bb42b2d860be7658470f03058152ae3a003707b80554f276e";
const BANK: &str = include_str!("starter.json");

// Word, sense, example (~ marks the word), translation, explanation, distractors.
// An empty distractor list denotes a typed answer.
type Row<'a> = (&'a str, &'a str, &'a str, &'a str, &'a str, Vec<&'a str>);

pub(super) fn questions(
    catalog: &FrequencyCatalog,
    targets: &[FrequencyTarget],
    types: &[&str],
    root: &Path,
) -> Result<Vec<BankItem>, AppError> {
    if catalog.kind != "word" || catalog.source_sha256 != SOURCE {
        return Ok(vec![]);
    }
    let by_word: HashMap<_, _> = targets.iter().map(|t| (t.text.as_str(), t)).collect();
    let bank_id = format!("starter-{}", digest(BANK.as_bytes()));
    let mut items = Vec::new();
    for (word, meaning, example, translation, explanation, distractors) in
        serde_json::from_str::<Vec<Row>>(BANK)?
    {
        let cloze = distractors.is_empty();
        let kind = if cloze { "cloze" } else { "recognition" };
        let Some(target) = by_word.get(word).filter(|_| types.contains(&kind)) else {
            continue;
        };
        let sentence = example.replace('~', word);
        let prompt = if cloze {
            format!(
                "{}\n填入表示「{}」的单词（{} 个字母）",
                example.replace('~', "___"),
                meaning,
                word.len()
            )
        } else {
            format!("{sentence}\n句中的 {word} 是什么意思？")
        };
        let mut choices = vec![];
        if !cloze {
            for text in std::iter::once(meaning).chain(distractors) {
                choices.push(Choice {
                    id: choices.len().to_string(),
                    text: text.into(),
                });
            }
        }
        let content = QuestionDraft {
            target: word.into(),
            meaning: meaning.into(),
            sentence,
            translation: translation.into(),
            prompt,
            choices,
            correct_option_id: (!cloze).then(|| "0".into()),
            accepted_answers: if cloze { vec![word.into()] } else { vec![] },
            explanation: explanation.into(),
            audio: None,
            origin: "内置高频词例题".into(),
        };
        content.validate(kind, false, root)?;
        items.push(BankItem {
            id: digest(format!("{bank_id}:{word}:{kind}").as_bytes()),
            bank_id: bank_id.clone(),
            catalog_id: catalog.id.clone(),
            target_rank: target.rank,
            target_key: target.target_key.clone(),
            lexeme_key: target.lexeme_key.clone(),
            kind: target.kind.clone(),
            sense_key: digest(format!("{word}:{meaning}").as_bytes()),
            question_type: kind.into(),
            state: "approved".into(),
            revision: 1,
            content,
            review_note: String::new(),
            reviewed_at: None,
        });
    }
    Ok(items)
}
