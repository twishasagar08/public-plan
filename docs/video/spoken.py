"""Spoken-form estimate of a narration line: numbers expanded as read aloud, then 2.4 words per second."""
import re
ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
def say_int(n):
    if n < 20: return ONES[n]
    if n < 100: return TENS[n // 10] + ("" if n % 10 == 0 else " " + ONES[n % 10])
    if n < 1000: return ONES[n // 100] + " hundred" + ("" if n % 100 == 0 else " " + say_int(n % 100))
    if n < 10**6: return say_int(n // 1000) + " thousand" + ("" if n % 1000 == 0 else " " + say_int(n % 1000))
    return say_int(n // 10**6) + " million" + ("" if n % 10**6 == 0 else " " + say_int(n % 10**6))
def say_num(m):
    s = m.group(0).replace(",", "")
    if "." in s:
        a, b = s.split(".")
        return (say_int(int(a)) if a else "") + " point " + " ".join(ONES[int(c)] for c in b)
    return say_int(int(s))
def spoken(text):
    t = re.sub(r"twishasagar08", "twisha sagar zero eight", text)
    t = re.sub(r"\d[\d,]*(\.\d+)?|\.\d+", say_num, t)
    return t
def words(text): return len(spoken(text).replace("-", " ").split())
def seconds(text): return words(text) / 2.4
