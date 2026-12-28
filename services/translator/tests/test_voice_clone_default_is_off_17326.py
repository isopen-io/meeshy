"""Une voix ne se reproduit que sur demande EXPLICITE (#17326).

Oublier l'argument ne doit jamais cloner : la passerelle est seule à savoir si
la personne a accepté, donc le silence vaut « non » à chaque porte du service.
"""

import ast
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parent.parent / "src"
NAMES = {"generate_voice_clone", "generateVoiceClone"}


def _is_true(node):
    if isinstance(node, ast.Call):
        candidates = [*node.args[:1], *(k.value for k in node.keywords if k.arg == "default")]
        return any(_is_true(c) for c in candidates)
    return isinstance(node, ast.Constant) and node.value is True


def _defaults(tree):
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            args = [*node.args.posonlyargs, *node.args.args]
            pairs = [*zip(args[len(args) - len(node.args.defaults):], node.args.defaults),
                     *zip(node.args.kwonlyargs, node.args.kw_defaults)]
            yield from ((a.lineno, d) for a, d in pairs if a.arg in NAMES and d is not None)
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id in NAMES and node.value is not None:
                yield node.lineno, node.value
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "get":
            if len(node.args) == 2 and isinstance(node.args[0], ast.Constant) and node.args[0].value in NAMES:
                yield node.lineno, node.args[1]


@pytest.mark.unit
def test_no_door_clones_a_voice_by_default():
    found = [(path.relative_to(SRC).as_posix(), line, _is_true(value))
             for path in sorted(SRC.rglob("*.py"))
             for line, value in _defaults(ast.parse(path.read_text(encoding="utf-8")))]

    assert len(found) >= 10, "le balayage ne voit plus les portes qu'il garde"
    assert [f"{path}:{line}" for path, line, cloned in found if cloned] == []
