//! Formula syntax: tokens, the syntax tree and the parser.
//!
//! ```text
//! formula  := lambda | or
//! lambda   := NAME "=>" formula | "(" NAME ("," NAME)* ")" "=>" formula      (function arguments only)
//! or       := and ("OR" and)*
//! and      := not ("AND" not)*
//! not      := "NOT" not | compare
//! compare  := concat (("=" | "<>" | "<" | "<=" | ">" | ">=") concat)?
//! concat   := add ("&" add)*
//! add      := mul (("+" | "-") mul)*
//! mul      := unary (("*" | "/") unary)*
//! unary    := "-" unary | postfix
//! postfix  := primary ("." NAME)*
//! primary  := NUMBER ["%"] | TEXT | TRUE | FALSE | NULL | NAME | NAME "(" args ")"
//!           | "(" formula ")" | "[" items "]" | "{" NAME ":" formula, ... "}"
//! ```
//! Keywords and function names are case-insensitive; names of inputs and values are not.
//!
//! Decision-table cells use unary tests: "-" or empty (anything), a comparison ("> 100"), a range
//! ("[1..10]", "(0..5]"), or a value to equal; alternatives separated by commas.

use crate::error::EngineError;
use crate::number::Num;

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(Num),
    Percent,
    Text(String),
    Name(String),
    LParen,
    RParen,
    LBracket,
    RBracket,
    LBrace,
    RBrace,
    Comma,
    Colon,
    Dot,
    DotDot,
    Arrow,
    Plus,
    Minus,
    Star,
    Slash,
    Amp,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    Eof,
}

#[derive(Debug, Clone)]
struct Token {
    tok: Tok,
    start: usize,
    end: usize,
}

fn lex(src: &str) -> Result<Vec<Token>, EngineError> {
    let chars: Vec<(usize, char)> = src.char_indices().collect();
    let mut out = Vec::new();
    let mut i = 0;
    let at = |i: usize| chars.get(i).map(|c| c.1);
    let pos = |i: usize| chars.get(i).map(|c| c.0).unwrap_or(src.len());
    while i < chars.len() {
        let c = chars[i].1;
        let start = pos(i);
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        let single = match c {
            '(' => Some(Tok::LParen),
            ')' => Some(Tok::RParen),
            '[' => Some(Tok::LBracket),
            ']' => Some(Tok::RBracket),
            '{' => Some(Tok::LBrace),
            '}' => Some(Tok::RBrace),
            ',' => Some(Tok::Comma),
            ':' => Some(Tok::Colon),
            '+' => Some(Tok::Plus),
            '-' => Some(Tok::Minus),
            '*' => Some(Tok::Star),
            '/' => Some(Tok::Slash),
            '&' => Some(Tok::Amp),
            '%' => Some(Tok::Percent),
            _ => None,
        };
        if let Some(t) = single {
            out.push(Token { tok: t, start, end: start + 1 });
            i += 1;
            continue;
        }
        let two = |a: char, b: char| c == a && at(i + 1) == Some(b);
        let (tok, len) = if two('.', '.') {
            (Tok::DotDot, 2)
        } else if c == '.' {
            (Tok::Dot, 1)
        } else if two('=', '>') {
            (Tok::Arrow, 2)
        } else if c == '=' {
            (Tok::Eq, 1)
        } else if two('<', '>') {
            (Tok::Ne, 2)
        } else if two('<', '=') {
            (Tok::Le, 2)
        } else if c == '<' {
            (Tok::Lt, 1)
        } else if two('>', '=') {
            (Tok::Ge, 2)
        } else if c == '>' {
            (Tok::Gt, 1)
        } else if c.is_ascii_digit() {
            let mut j = i;
            while at(j).is_some_and(|c| c.is_ascii_digit()) {
                j += 1;
            }
            if at(j) == Some('.') && at(j + 1).is_some_and(|c| c.is_ascii_digit()) {
                j += 1;
                while at(j).is_some_and(|c| c.is_ascii_digit()) {
                    j += 1;
                }
            }
            let text = &src[start..pos(j)];
            let n = Num::parse(text).map_err(|e| EngineError::model(e.message).at_span([start, pos(j)]))?;
            out.push(Token { tok: Tok::Num(n), start, end: pos(j) });
            i = j;
            continue;
        } else if c == '"' {
            let mut j = i + 1;
            let mut s = String::new();
            loop {
                match at(j) {
                    None => return Err(EngineError::model("text is missing its closing quote").at_span([start, src.len()])),
                    Some('"') => break,
                    Some('\\') => {
                        match at(j + 1) {
                            Some('"') => s.push('"'),
                            Some('\\') => s.push('\\'),
                            Some('n') => s.push('\n'),
                            _ => return Err(EngineError::model("unknown escape in text; use \\\" \\\\ or \\n").at_span([pos(j), pos(j + 2)])),
                        }
                        j += 2;
                    }
                    Some(ch) => {
                        s.push(ch);
                        j += 1;
                    }
                }
            }
            out.push(Token { tok: Tok::Text(s), start, end: pos(j + 1) });
            i = j + 1;
            continue;
        } else if c.is_ascii_alphabetic() || c == '_' {
            let mut j = i;
            while at(j).is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
                j += 1;
            }
            out.push(Token { tok: Tok::Name(src[start..pos(j)].to_string()), start, end: pos(j) });
            i = j;
            continue;
        } else {
            return Err(EngineError::model(format!("unexpected character '{c}'")).at_span([start, start + c.len_utf8()]));
        };
        out.push(Token { tok, start, end: start + len });
        i += len;
    }
    out.push(Token { tok: Tok::Eof, start: src.len(), end: src.len() });
    Ok(out)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
    Concat,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    And,
    Or,
}

impl BinOp {
    pub fn symbol(&self) -> &'static str {
        match self {
            BinOp::Add => "+",
            BinOp::Sub => "-",
            BinOp::Mul => "*",
            BinOp::Div => "/",
            BinOp::Concat => "&",
            BinOp::Eq => "=",
            BinOp::Ne => "<>",
            BinOp::Lt => "<",
            BinOp::Le => "<=",
            BinOp::Gt => ">",
            BinOp::Ge => ">=",
            BinOp::And => "AND",
            BinOp::Or => "OR",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ExprKind {
    Num(Num),
    Text(String),
    Bool(bool),
    Null,
    Name(String),
    Field(Box<Expr>, String),
    /// Function name (upper-cased for built-ins is done by the checker), arguments.
    Call(String, Vec<Expr>),
    List(Vec<Expr>),
    Record(Vec<(String, Expr)>),
    Neg(Box<Expr>),
    Not(Box<Expr>),
    Bin(BinOp, Box<Expr>, Box<Expr>),
    Lambda(Vec<String>, Box<Expr>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Expr {
    pub kind: ExprKind,
    pub span: [usize; 2],
    /// Set by the type checker: 1 when a SUM adds money, so an empty sum is a money zero.
    pub hint: std::cell::Cell<u8>,
}

impl Expr {
    pub fn new(kind: ExprKind, span: [usize; 2]) -> Expr {
        Expr { kind, span, hint: std::cell::Cell::new(0) }
    }
}

/// One alternative of a decision-table cell.
#[derive(Debug, Clone, PartialEq)]
pub enum Test {
    Any,
    Compare(BinOp, Expr),
    Range { low: Expr, low_inclusive: bool, high: Expr, high_inclusive: bool },
    Equals(Expr),
}

struct Parser {
    toks: Vec<Token>,
    i: usize,
}

const MAX_DEPTH: usize = 64;

impl Parser {
    fn peek(&self) -> &Tok {
        &self.toks[self.i].tok
    }
    fn peek_at(&self, k: usize) -> &Tok {
        &self.toks[(self.i + k).min(self.toks.len() - 1)].tok
    }
    fn span_here(&self) -> [usize; 2] {
        [self.toks[self.i].start, self.toks[self.i].end]
    }
    fn bump(&mut self) -> Token {
        let t = self.toks[self.i].clone();
        if self.i < self.toks.len() - 1 {
            self.i += 1;
        }
        t
    }
    fn expect(&mut self, t: Tok, what: &str) -> Result<Token, EngineError> {
        if *self.peek() == t {
            Ok(self.bump())
        } else {
            Err(EngineError::model(format!("expected {what}")).at_span(self.span_here()))
        }
    }
    fn is_kw(&self, kw: &str) -> bool {
        matches!(self.peek(), Tok::Name(n) if n.eq_ignore_ascii_case(kw))
    }

    fn formula(&mut self, depth: usize) -> Result<Expr, EngineError> {
        if depth > MAX_DEPTH {
            return Err(EngineError::model("formula is nested too deeply").at_span(self.span_here()));
        }
        // lambda forms
        if let (Tok::Name(n), Tok::Arrow) = (self.peek().clone(), self.peek_at(1).clone()) {
            let start = self.bump().start;
            self.bump();
            let body = self.formula(depth + 1)?;
            let end = body.span[1];
            return Ok(Expr::new(ExprKind::Lambda(vec![n], Box::new(body)), [start, end]));
        }
        if *self.peek() == Tok::LParen {
            let mut k = 1;
            let mut names = Vec::new();
            let mut is_lambda = false;
            while let Tok::Name(n) = self.peek_at(k) {
                names.push(n.clone());
                match self.peek_at(k + 1) {
                    Tok::Comma => k += 2,
                    Tok::RParen => {
                        is_lambda = *self.peek_at(k + 2) == Tok::Arrow;
                        k += 3;
                        break;
                    }
                    _ => break,
                }
            }
            if is_lambda {
                let start = self.toks[self.i].start;
                for _ in 0..k {
                    self.bump();
                }
                let body = self.formula(depth + 1)?;
                let end = body.span[1];
                return Ok(Expr::new(ExprKind::Lambda(names, Box::new(body)), [start, end]));
            }
        }
        self.or(depth)
    }

    fn bin(l: Expr, op: BinOp, r: Expr) -> Expr {
        let span = [l.span[0], r.span[1]];
        Expr::new(ExprKind::Bin(op, Box::new(l), Box::new(r)), span)
    }

    fn or(&mut self, d: usize) -> Result<Expr, EngineError> {
        let mut l = self.and(d)?;
        while self.is_kw("OR") {
            self.bump();
            let r = self.and(d)?;
            l = Self::bin(l, BinOp::Or, r);
        }
        Ok(l)
    }
    fn and(&mut self, d: usize) -> Result<Expr, EngineError> {
        let mut l = self.not(d)?;
        while self.is_kw("AND") {
            self.bump();
            let r = self.not(d)?;
            l = Self::bin(l, BinOp::And, r);
        }
        Ok(l)
    }
    fn not(&mut self, d: usize) -> Result<Expr, EngineError> {
        if self.is_kw("NOT") && *self.peek_at(1) != Tok::LParen {
            let start = self.bump().start;
            let e = self.not(d + 1)?;
            let end = e.span[1];
            return Ok(Expr::new(ExprKind::Not(Box::new(e)), [start, end]));
        }
        self.compare(d)
    }
    fn cmp_op(t: &Tok) -> Option<BinOp> {
        Some(match t {
            Tok::Eq => BinOp::Eq,
            Tok::Ne => BinOp::Ne,
            Tok::Lt => BinOp::Lt,
            Tok::Le => BinOp::Le,
            Tok::Gt => BinOp::Gt,
            Tok::Ge => BinOp::Ge,
            _ => return None,
        })
    }
    fn compare(&mut self, d: usize) -> Result<Expr, EngineError> {
        let l = self.concat(d)?;
        if let Some(op) = Self::cmp_op(self.peek()) {
            self.bump();
            let r = self.concat(d)?;
            if Self::cmp_op(self.peek()).is_some() {
                return Err(EngineError::model("comparisons cannot be chained; join them with AND").at_span(self.span_here()));
            }
            return Ok(Self::bin(l, op, r));
        }
        Ok(l)
    }
    fn concat(&mut self, d: usize) -> Result<Expr, EngineError> {
        let mut l = self.add(d)?;
        while *self.peek() == Tok::Amp {
            self.bump();
            let r = self.add(d)?;
            l = Self::bin(l, BinOp::Concat, r);
        }
        Ok(l)
    }
    fn add(&mut self, d: usize) -> Result<Expr, EngineError> {
        let mut l = self.mul(d)?;
        loop {
            let op = match self.peek() {
                Tok::Plus => BinOp::Add,
                Tok::Minus => BinOp::Sub,
                _ => return Ok(l),
            };
            self.bump();
            let r = self.mul(d)?;
            l = Self::bin(l, op, r);
        }
    }
    fn mul(&mut self, d: usize) -> Result<Expr, EngineError> {
        let mut l = self.unary(d)?;
        loop {
            let op = match self.peek() {
                Tok::Star => BinOp::Mul,
                Tok::Slash => BinOp::Div,
                _ => return Ok(l),
            };
            self.bump();
            let r = self.unary(d)?;
            l = Self::bin(l, op, r);
        }
    }
    fn unary(&mut self, d: usize) -> Result<Expr, EngineError> {
        if *self.peek() == Tok::Minus {
            let start = self.bump().start;
            let e = self.unary(d + 1)?;
            let end = e.span[1];
            return Ok(Expr::new(ExprKind::Neg(Box::new(e)), [start, end]));
        }
        self.postfix(d)
    }
    fn postfix(&mut self, d: usize) -> Result<Expr, EngineError> {
        let mut e = self.primary(d)?;
        while *self.peek() == Tok::Dot {
            self.bump();
            let t = self.bump();
            let Tok::Name(n) = t.tok else {
                return Err(EngineError::model("expected a field name after '.'").at_span([t.start, t.end]));
            };
            let span = [e.span[0], t.end];
            e = Expr::new(ExprKind::Field(Box::new(e), n), span);
        }
        Ok(e)
    }
    fn primary(&mut self, d: usize) -> Result<Expr, EngineError> {
        if d > MAX_DEPTH {
            return Err(EngineError::model("formula is nested too deeply").at_span(self.span_here()));
        }
        let t = self.bump();
        let span = [t.start, t.end];
        let kind = match t.tok {
            Tok::Num(n) => {
                if *self.peek() == Tok::Percent {
                    let p = self.bump();
                    let v = n.div(&Num::int(100))?;
                    return Ok(Expr::new(ExprKind::Num(v), [t.start, p.end]));
                }
                ExprKind::Num(n)
            }
            Tok::Text(s) => ExprKind::Text(s),
            Tok::Name(n) if n.eq_ignore_ascii_case("TRUE") => ExprKind::Bool(true),
            Tok::Name(n) if n.eq_ignore_ascii_case("FALSE") => ExprKind::Bool(false),
            Tok::Name(n) if n.eq_ignore_ascii_case("NULL") => ExprKind::Null,
            Tok::Name(n) => {
                if *self.peek() == Tok::LParen {
                    self.bump();
                    let mut args = Vec::new();
                    if *self.peek() != Tok::RParen {
                        loop {
                            args.push(self.formula(d + 1)?);
                            if *self.peek() == Tok::Comma {
                                self.bump();
                                continue;
                            }
                            break;
                        }
                    }
                    let close = self.expect(Tok::RParen, "')' to close the function call")?;
                    return Ok(Expr::new(ExprKind::Call(n, args), [t.start, close.end]));
                }
                ExprKind::Name(n)
            }
            Tok::LParen => {
                let inner = self.formula(d + 1)?;
                let close = self.expect(Tok::RParen, "')'")?;
                return Ok(Expr::new(inner.kind, [t.start, close.end]));
            }
            Tok::LBracket => {
                let mut items = Vec::new();
                if *self.peek() != Tok::RBracket {
                    loop {
                        items.push(self.formula(d + 1)?);
                        if *self.peek() == Tok::Comma {
                            self.bump();
                            continue;
                        }
                        break;
                    }
                }
                let close = self.expect(Tok::RBracket, "']' to close the list")?;
                return Ok(Expr::new(ExprKind::List(items), [t.start, close.end]));
            }
            Tok::LBrace => {
                let mut fields: Vec<(String, Expr)> = Vec::new();
                if *self.peek() != Tok::RBrace {
                    loop {
                        let nt = self.bump();
                        let Tok::Name(name) = nt.tok else {
                            return Err(EngineError::model("expected a field name in the record").at_span([nt.start, nt.end]));
                        };
                        if fields.iter().any(|(k, _)| *k == name) {
                            return Err(EngineError::model(format!("field \"{name}\" appears twice")).at_span([nt.start, nt.end]));
                        }
                        self.expect(Tok::Colon, "':' after the field name")?;
                        fields.push((name, self.formula(d + 1)?));
                        if *self.peek() == Tok::Comma {
                            self.bump();
                            continue;
                        }
                        break;
                    }
                }
                let close = self.expect(Tok::RBrace, "'}' to close the record")?;
                return Ok(Expr::new(ExprKind::Record(fields), [t.start, close.end]));
            }
            Tok::Eof => return Err(EngineError::model("the formula ends too early").at_span(span)),
            _ => return Err(EngineError::model("unexpected symbol").at_span(span)),
        };
        Ok(Expr::new(kind, span))
    }

    fn test(&mut self) -> Result<Test, EngineError> {
        if let Some(op) = Self::cmp_op(self.peek()) {
            self.bump();
            return Ok(Test::Compare(op, self.concat(0)?));
        }
        if matches!(self.peek(), Tok::LBracket | Tok::LParen) {
            // a range if a ".." appears before the matching close
            let save = self.i;
            let low_inclusive = *self.peek() == Tok::LBracket;
            self.bump();
            if let Ok(low) = self.concat(0) {
                if *self.peek() == Tok::DotDot {
                    self.bump();
                    let high = self.concat(0)?;
                    let high_inclusive = match self.peek() {
                        Tok::RBracket => true,
                        Tok::RParen => false,
                        _ => return Err(EngineError::model("expected ']' or ')' to close the range").at_span(self.span_here())),
                    };
                    self.bump();
                    return Ok(Test::Range { low, low_inclusive, high, high_inclusive });
                }
            }
            self.i = save;
        }
        Ok(Test::Equals(self.concat(0)?))
    }
}

pub fn parse_formula(src: &str) -> Result<Expr, EngineError> {
    if src.len() > 20_000 {
        return Err(EngineError::limit("formulas are limited to 20,000 characters"));
    }
    let mut p = Parser { toks: lex(src)?, i: 0 };
    let e = p.formula(0)?;
    if *p.peek() != Tok::Eof {
        return Err(EngineError::model("unexpected text after the end of the formula").at_span(p.span_here()));
    }
    Ok(e)
}

pub fn parse_cell(src: &str) -> Result<Vec<Test>, EngineError> {
    let trimmed = src.trim();
    if trimmed.is_empty() || trimmed == "-" {
        return Ok(vec![Test::Any]);
    }
    let mut p = Parser { toks: lex(src)?, i: 0 };
    let mut tests = vec![p.test()?];
    while *p.peek() == Tok::Comma {
        p.bump();
        tests.push(p.test()?);
    }
    if *p.peek() != Tok::Eof {
        return Err(EngineError::model("unexpected text in the condition").at_span(p.span_here()));
    }
    Ok(tests)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_precedence_and_lambdas() {
        let e = parse_formula("a + b * 2 > 3 AND NOT done").unwrap();
        assert!(matches!(e.kind, ExprKind::Bin(BinOp::And, ..)));
        let e = parse_formula("SUM(lines, x => x.net * 16%)").unwrap();
        let ExprKind::Call(name, args) = e.kind else { panic!() };
        assert_eq!(name, "SUM");
        assert!(matches!(args[1].kind, ExprKind::Lambda(..)));
        let e = parse_formula("REDUCE(xs, 0, (acc, x) => acc + x)").unwrap();
        let ExprKind::Call(_, args) = e.kind else { panic!() };
        assert!(matches!(&args[2].kind, ExprKind::Lambda(p, _) if p.len() == 2));
        assert!(parse_formula("(a + b) * c").is_ok());
        assert!(parse_formula("{net: 1, parts: [1, 2]}").is_ok());
    }

    #[test]
    fn reports_errors_with_positions() {
        let e = parse_formula("a + ").unwrap_err();
        assert_eq!(e.span, Some([4, 4]));
        assert!(parse_formula("1 < 2 < 3").is_err());
        assert!(parse_formula("\"open").is_err());
    }

    #[test]
    fn parses_cells() {
        assert_eq!(parse_cell("-").unwrap(), vec![Test::Any]);
        assert!(matches!(parse_cell("> 100").unwrap()[0], Test::Compare(BinOp::Gt, _)));
        assert!(matches!(parse_cell("[1..10)").unwrap()[0], Test::Range { low_inclusive: true, high_inclusive: false, .. }));
        assert_eq!(parse_cell("\"A\", \"B\"").unwrap().len(), 2);
    }
}
