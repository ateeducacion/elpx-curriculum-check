import json

from elpx_curriculum_check.__main__ import main


def test_cli_prints_the_report_and_exits_1_when_a_rule_fails(corpus, curriculum_path, capsys):
    root, _ = corpus
    code = main([str(root / "edge/lomloe-stale-text.elpx"), "--curriculum", str(curriculum_path)])
    report = json.loads(capsys.readouterr().out)
    assert code == 1
    assert any(r["rule"] == "DEC-001" and r["status"] == "FAIL" for r in report["results"])


def test_cli_exits_0_when_nothing_fails(corpus, curriculum_path, capsys):
    root, _ = corpus
    assert main([str(root / "valid/lomloe-es-cn.elpx"), "--curriculum", str(curriculum_path)]) == 0


def test_cli_reports_a_package_it_cannot_read_and_exits_2(corpus, curriculum_path, capsys):
    root, _ = corpus
    code = main([str(root / "invalid/zip-slip.elpx"), "--curriculum", str(curriculum_path)])
    assert code == 2
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "UNSAFE_PATH"


def test_cli_checks_the_declared_scope(corpus, curriculum_path, capsys):
    root, _ = corpus
    package, curriculum = str(root / "valid/lomloe-es-cn.elpx"), str(curriculum_path)
    assert main([package, "--curriculum", curriculum, "--scope", "SBIG02"]) == 1
    assert json.loads(capsys.readouterr().out)["scope"] == ["asig:SBIG02"]
    assert main([package, "--curriculum", curriculum, "--scope", "SBIG01"]) == 0


def test_cli_declares_the_resource_type(corpus, curriculum_path, capsys):
    root, _ = corpus
    package, curriculum = str(root / "valid/lomloe-es-cn.elpx"), str(curriculum_path)
    main([package, "--curriculum", curriculum, "--type", "oa", "--includes-evaluation"])
    kind = json.loads(capsys.readouterr().out)["resourceType"]
    assert (kind["declared"], kind["includesEvaluation"]) == ("oa", True)
    main([package, "--curriculum", curriculum])
    assert json.loads(capsys.readouterr().out)["resourceType"]["declared"] is None


def test_cli_chooses_the_assessment_vocabulary(corpus, curriculum_path, capsys):
    root, _ = corpus
    package, curriculum = str(root / "valid/lomloe-es-cn.elpx"), str(curriculum_path)
    main([package, "--curriculum", curriculum, "--glossary", "general"])
    assert json.loads(capsys.readouterr().out)["glossary"] == "general"
    main([package, "--curriculum", curriculum])
    assert json.loads(capsys.readouterr().out)["glossary"] == "canarias"
