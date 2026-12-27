"""회원 등급에 따른 대출 한도."""

MEMBER_GRADE_LIMITS = {"basic": 5, "plus": 10, "staff": 30}


def member_grade(loans_last_year: int) -> str:
    """지난해 대출 권수로 회원 등급을 정합니다."""
    if loans_last_year >= 50:
        return "plus"
    return "basic"
