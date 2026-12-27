package example.library.reservation;

/** 예약 대기열: 반납된 책을 예약한 회원에게 차례로 알립니다. */
public class ReservationQueue {
    private final java.util.ArrayDeque<String> waiting = new java.util.ArrayDeque<>();

    public void reserve(String memberId) {
        waiting.addLast(memberId);
    }

    public String nextMember() {
        return waiting.pollFirst();
    }
}
