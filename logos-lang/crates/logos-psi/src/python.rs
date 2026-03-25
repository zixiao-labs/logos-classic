//! Python-specific PSI enrichment
//!
//! Handles Python builtins registration, `self.attr` resolution,
//! and known import suppressions.

/// Python builtin names that should not be flagged as unresolved references
pub const PYTHON_BUILTINS: &[&str] = &[
    // Built-in functions
    "print", "len", "range", "type", "int", "float", "str", "bool",
    "list", "dict", "set", "tuple", "bytes", "bytearray",
    "abs", "all", "any", "ascii", "bin", "callable", "chr",
    "classmethod", "compile", "complex", "delattr", "dir", "divmod",
    "enumerate", "eval", "exec", "filter", "format", "frozenset",
    "getattr", "globals", "hasattr", "hash", "help", "hex", "id",
    "input", "isinstance", "issubclass", "iter", "map", "max", "min",
    "next", "object", "oct", "open", "ord", "pow", "property",
    "repr", "reversed", "round", "setattr", "slice", "sorted",
    "staticmethod", "sum", "super", "vars", "zip",
    // Built-in constants
    "True", "False", "None", "NotImplemented", "Ellipsis",
    "__name__", "__file__", "__doc__", "__all__", "__spec__",
    "__package__", "__loader__", "__builtins__",
    // Built-in exceptions
    "Exception", "BaseException", "ValueError", "TypeError",
    "KeyError", "IndexError", "AttributeError", "ImportError",
    "RuntimeError", "StopIteration", "OSError", "IOError",
    "FileNotFoundError", "NotImplementedError", "ZeroDivisionError",
    "AssertionError", "NameError", "SyntaxError", "OverflowError",
    // Special names
    "self", "cls", "__init__", "__str__", "__repr__", "__len__",
    "__getitem__", "__setitem__", "__delitem__", "__contains__",
    "__iter__", "__next__", "__enter__", "__exit__", "__call__",
    "__eq__", "__ne__", "__lt__", "__gt__", "__le__", "__ge__",
    "__hash__", "__bool__", "__add__", "__sub__", "__mul__",
];

/// Known Python standard library module names
pub const PYTHON_STDLIB_MODULES: &[&str] = &[
    "os", "sys", "pathlib", "typing", "json", "re", "math",
    "collections", "functools", "itertools", "operator",
    "io", "abc", "copy", "datetime", "enum", "logging",
    "subprocess", "threading", "multiprocessing", "asyncio",
    "unittest", "dataclasses", "argparse", "configparser",
    "csv", "hashlib", "http", "urllib", "socket", "ssl",
    "sqlite3", "xml", "html", "email", "textwrap", "shutil",
    "tempfile", "glob", "fnmatch", "pickle", "shelve",
    "struct", "codecs", "unicodedata", "string", "pprint",
    "traceback", "warnings", "contextlib", "inspect",
];

/// Check if a name is a Python builtin
pub fn is_python_builtin(name: &str) -> bool {
    PYTHON_BUILTINS.contains(&name)
}

/// Check if a module name is a known stdlib module
pub fn is_python_stdlib_module(name: &str) -> bool {
    PYTHON_STDLIB_MODULES.contains(&name)
}
