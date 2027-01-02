خط سير السيارات – خطوات التشغيل (مرة واحدة)

1) مشروع Firebase
   - ادخل console.firebase.google.com بإيميل جوجل، واعمل Add project (مثلاً ohf-triplog)، ومش محتاج Google Analytics.
   - Build > Authentication > Get started > Sign-in method > Email/Password > فعّل "Email link (passwordless sign-in)" واحفظ.
   - Build > Firestore Database > Create database > اختار مكان قريب (مثلاً europe-west) > Production mode.
   - Firestore > Rules: امسح اللي موجود والصق محتوى ملف firestore.rules واضغط Publish.

2) أول مسؤول متابعة (أنت)
   - Firestore > Data > Start collection > اسمها allowed
   - Document ID = إيميلك بحروف صغيرة (مثلاً ahmed@example.com)
   - Fields: role = admin (string) ، name = اسمك (string) > Save.
   - بعد كده كل الإيميلات التانية بتضيفها من جوه التطبيق (تبويب المتابعة).

3) إعدادات التطبيق
   - Project settings (الترس) > Your apps > اضغط أيقونة الويب </> > سجّل التطبيق.
   - انسخ الـ firebaseConfig والصقه في ملف config.js مكان PASTE_HERE.

4) رفع التطبيق على النت
   - ارفع الفولدر ده كله على أي استضافة مواقع ثابتة بـ https، مثلاً Netlify Drop (app.netlify.com/drop):
     اسحب الفولدر وسيبه في الصفحة، هيديك لينك.
   - ارجع Firebase > Authentication > Settings > Authorized domains > Add domain > حط دومين اللينك (مثلاً ohf-triplog.netlify.app).

5) الاستخدام
   - ابعت اللينك للموظفين. كل موظف يكتب إيميله، يوصله لينك دخول، يفتحه من نفس الموبايل.
   - من قايمة المتصفح: "إضافة إلى الشاشة الرئيسية" عشان يبقى زي التطبيق.
   - من تبويب المتابعة: اضغط "تحميل أسعار العقد الأصلية" مرة واحدة أول مرة.

ملاحظات
   - الخطة المجانية (Spark) غالبًا بتكفي لعدد الرحلات ده، بس راجع حدودها الحالية في صفحة Usage and billing.
   - الموظف بيدخل باللينك مرة واحدة على كل موبايل، وبعدها بيفضل مسجل دخول.
   - إيميل لينك الدخول بيتبعت من Firebase، ممكن يروح الـ Spam أول مرة.
