import assert from "node:assert/strict";
import { test } from "node:test";
import { companyDomainFromEmail, normalizeDomain } from "./identity";
import { parseCsv, toImportRows } from "./csv";

test("a company's website reduces to one domain however it is written", () => {
  for (const value of ["Acme.com", "https://www.acme.com/about?x=1", "acme.com:443", " www.acme.com. "]) {
    assert.equal(normalizeDomain(value), "acme.com");
  }
  assert.equal(normalizeDomain("not a domain"), null);
  assert.equal(normalizeDomain(""), null);
});

test("a personal mailbox implies no company", () => {
  assert.equal(companyDomainFromEmail("a@gmail.com"), null);
  assert.equal(companyDomainFromEmail("Priya@Acme.com"), "acme.com");
});

test("CSV cells keep commas, quotes and line breaks", () => {
  assert.deepEqual(parseCsv('\uFEFFName,Notes\r\n"Lee, Ann","said ""hi""\nthen left"\r\n\r\n'), [
    ["Name", "Notes"],
    ["Lee, Ann", 'said "hi"\nthen left'],
  ]);
  assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
});

test("headers map to fields, and unknown ones are reported", () => {
  const { rows, ignored } = toImportRows(
    parseCsv("First Name,Last Name,Email Address,Company,Shoe size\nAnn,Lee,ann@acme.com,Acme,38"),
    "people"
  );
  assert.deepEqual(rows, [{ name: "Ann Lee", email: "ann@acme.com", company: "Acme" }]);
  assert.deepEqual(ignored, ["Shoe size"]);
});
