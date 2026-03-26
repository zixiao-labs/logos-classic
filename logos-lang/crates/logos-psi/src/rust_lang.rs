//! Rust-specific PSI enrichment
//!
//! Handles Rust builtins registration, `self`/`Self` resolution,
//! module path resolution, and known import suppressions.

/// Rust standard library types and traits that should not be flagged as unresolved
pub const RUST_BUILTINS: &[&str] = &[
    // Primitive types
    "bool", "char", "i8", "i16", "i32", "i64", "i128", "isize",
    "u8", "u16", "u32", "u64", "u128", "usize",
    "f32", "f64", "str",
    // Prelude types
    "Option", "Some", "None", "Result", "Ok", "Err",
    "Box", "Vec", "String", "ToString",
    "Clone", "Copy", "Debug", "Default", "Display",
    "Drop", "Eq", "Hash", "Ord", "PartialEq", "PartialOrd",
    "Send", "Sync", "Sized", "Unpin",
    "From", "Into", "TryFrom", "TryInto",
    "Iterator", "IntoIterator", "ExactSizeIterator", "DoubleEndedIterator",
    "Fn", "FnMut", "FnOnce",
    "AsRef", "AsMut", "Borrow", "BorrowMut", "ToOwned",
    // Common std types
    "Arc", "Rc", "Cell", "RefCell", "Mutex", "RwLock",
    "HashMap", "HashSet", "BTreeMap", "BTreeSet",
    "VecDeque", "LinkedList", "BinaryHeap",
    "Path", "PathBuf", "File", "Read", "Write", "Seek",
    "BufReader", "BufWriter", "BufRead",
    "Cow", "Pin", "PhantomData",
    // Common macros
    "println", "eprintln", "print", "eprint",
    "format", "write", "writeln",
    "vec", "todo", "unimplemented", "unreachable",
    "panic", "assert", "assert_eq", "assert_ne",
    "debug_assert", "debug_assert_eq", "debug_assert_ne",
    "cfg", "include", "include_str", "include_bytes",
    "env", "concat", "stringify", "line", "column", "file", "module_path",
    // Special identifiers
    "self", "Self", "crate", "super",
];

/// Check if a name is a Rust builtin (prelude type, macro, or special keyword)
pub fn is_rust_builtin(name: &str) -> bool {
    RUST_BUILTINS.contains(&name)
}

/// Check if a name looks like a macro invocation (ends with `!`)
pub fn is_macro_call(name: &str) -> bool {
    name.ends_with('!')
}
