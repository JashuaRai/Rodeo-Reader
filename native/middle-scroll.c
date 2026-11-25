#include <CoreGraphics/CoreGraphics.h>
#include <math.h>
#include <stdio.h>
#include <unistd.h>

int main(void) {
    const pid_t parent = getppid();
    CGPoint last = CGPointZero;
    int first = 1;
    while (parent > 1 && getppid() == parent &&
           CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonCenter)) {
        CGEventRef event = CGEventCreate(NULL);
        if (!event) return 1;
        const CGPoint point = CGEventGetLocation(event);
        CFRelease(event);
        if (first || !CGPointEqualToPoint(point, last)) {
            printf("%ld %ld\n", lround(point.x), lround(point.y));
            if (fflush(stdout) != 0) return 1;
        }
        first = 0;
        last = point;
        usleep(8000);
    }
    return 0;
}
