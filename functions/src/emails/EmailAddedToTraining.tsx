import React from "react";

import {
  Html,
  Head,
  Body,
  Container,
  Heading,
  Text,
  Img,
} from "@react-email/components";

interface ReservationNotificationProps {
  userFirstName: string;
  course: string;
  date: string;
  startTime: string;
  endTime: string;
  lineNumber: number;
  promoCodesString: string;
  promoRedeemUrl?: string;
  discipline: string;
}

export function ReservationNotification({
  userFirstName,
  course,
  date,
  startTime,
  endTime,
  lineNumber,
  promoCodesString,
  promoRedeemUrl,
  discipline,
}: ReservationNotificationProps) {
  /*
   * The clubs already on the training, as the page sends them: comma-joined
   * in the `discipline` slot, which this mail has always used for that (the
   * template said so long before it was given anything).
   */
  const clubs = (discipline ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

  return (
    <Html>
      <Head>
        <style>
          {`
          .ResCreatedText{
            color: #008000;
            font-size: 20px;
            font-weight: bold;
          }
          
          .heading{
            font-size: 28px;
          }

          p{
            font-size: 18px;
          }

          .body{
            display: flex;
            font-family: Helvetica, sans-serif;
          }

          .container{
            width: 80%;
            background-color: #fafafa;
            padding-left: 2vw;
            padding-right: 2vw;
            padding-top: 2vw;
            border-radius: 1vw;
            margin-top: 4vw;
            margin-bottom: 1vw;
          }
        
        `}
        </style>
      </Head>
      <Body className="body">
        <Container className="container">
          <Img
            src="cid:zsl-logo"
            alt="Ski Team Slovakia"
            width="100"
            style={{ paddingLeft: "1vw" }}
          />
          <Heading className="heading">Dobrý deň {userFirstName},</Heading>
          <Text>
            <p>
              <b>úspešne ste sa pridali na tréning. </b>
            </p>
            <p>
              {" "}
              Pridali ste sa{" "}
              {clubs.length > 0 ? (
                <>
                  {clubs.length > 1 ? "ku klubom " : "ku klubu "}
                  <b>
                    {clubs.length > 1
                      ? `${clubs.slice(0, -1).join(", ")} a ${clubs[clubs.length - 1]}`
                      : clubs[0]}
                  </b>{" "}
                </>
              ) : null}
              v deň <b>{date}</b> na tréning od <b>{startTime}</b> do{" "}
              <b>{endTime}</b> v trati <b>{lineNumber}</b> .
            </p>

            {/* variable discipline used as origin sport club which created reservation*/}

            {/* All of it under one condition: without a code there is
                nothing to use and nowhere to use it. */}
            {promoCodesString && (
              <>
                {/* One per line: they arrive comma-joined, and a club
                    ordering three tickets had them run together on one
                    line, with a label in the singular. */}
                <p>
                  <b>
                    {promoCodesString.split(",").filter(Boolean).length > 1
                      ? "Promo kódy:"
                      : "Promo kód:"}
                  </b>
                  {promoCodesString
                    .split(",")
                    .map((code) => code.trim())
                    .filter(Boolean)
                    .map((code) => (
                      <React.Fragment key={code}>
                        <br />
                        {code}
                      </React.Fragment>
                    ))}
                </p>
                <p>
                  {promoCodesString.split(",").filter(Boolean).length > 1
                    ? "Promokódy použite na zakúpenie Vašich tréningových lístkov."
                    : "Promokód použite na zakúpenie Vašich tréningových lístkov."}
                </p>
                {promoRedeemUrl && (
                  <p>
                    <b>
                      {promoCodesString.split(",").filter(Boolean).length > 1
                        ? "Kódy môžete uplatniť na: "
                        : "Kód môžete uplatniť na: "}
                    </b>
                    <a href={promoRedeemUrl}>Link na stránku.</a>
                  </p>
                )}
              </>
            )}

            <p> S pozdravom,</p>
          </Text>
          <Img
            src="cid:zsl-logo"
            alt="ZSL Logo"
            width="100"
            style={{ paddingBottom: "30px" }}
          />
        </Container>
      </Body>
    </Html>
  );
}

export default ReservationNotification;
