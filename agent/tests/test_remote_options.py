from arena_agent.remote import normalize_stream_options


def test_stream_options_allow_full_quality_and_high_fps():
    assert normalize_stream_options(100, 60, 1920) == (100, 60, 1920)
    assert normalize_stream_options(30, 30, 1280) == (30, 30, 1280)


def test_stream_options_clamp_to_supported_range():
    assert normalize_stream_options(0, 0, 0) == (60, 8, 1600)
    assert normalize_stream_options(150, 120, 9999) == (100, 60, 3840)
    assert normalize_stream_options(10, 1, 100) == (20, 1, 640)
